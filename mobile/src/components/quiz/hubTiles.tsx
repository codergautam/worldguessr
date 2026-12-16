/**
 * What the quiz hub shows for a mode (web: components/quiz/hubPreviews.js): a
 * small Tile for its row and a live Preview for its sheet or panel. A mode gets the
 * view made for its pool (capitals), else the one for its stimulus kind (the
 * flag hand, the outlines), so a new mode of a known kind needs nothing here.
 * test/mobileQuizHub.test.js fails when an enabled mode's kind has no renderer.
 */
import { memo, useCallback, useEffect, useMemo, useReducer, useRef, useState, type ComponentProps, type ComponentType, type ReactNode } from 'react';
import { Animated, Easing, Platform, StyleSheet, Text, View } from 'react-native';
import { Image, useImage } from 'expo-image';
import Svg, { Defs, FeColorMatrix, FeGaussianBlur, Filter, G, Image as SvgImage, Mask, Path, RadialGradient, Rect, Stop } from 'react-native-svg';
import Ionicons from '@expo/vector-icons/Ionicons';
import shapesData from '@modes/shapes.json';
import stateShapesData from '@modes/states/shapes.json';
import { QUIZ_COUNTRIES } from '@shared/modes/data/countries';
import { generateRounds } from '@shared/modes/rounds';
import { defaultRegion, flagSrc, quizOf } from '@shared/modes/client';
import { colors } from '../../shared';
import { GAME_HUD_MAX_FONT_MULT } from '../../styles/webType';

type Country = { code: string; continent: string; tier: number; shapeOk: boolean };
type Round = { country: string; text?: string };
type Shape = { d: string; viewBox: string };
const SHAPES = (shapesData as { shapes: Record<string, Shape> }).shapes;
// States: eight outlines a board, its best-known first (web: the same file).
const STATE_SHAPES = (stateShapesData as { shapes: Record<string, Shape> }).shapes;
const boardCodes = (region: string) => Object.keys(STATE_SHAPES).filter((c) => c.startsWith(`${region}-`));
const COUNTRIES = QUIZ_COUNTRIES as Country[];

// A preview steps every PERIOD ms while it is shown (its sheet open, or its
// panel beside the rail) and the hub has focus, the first time after LEAD ms,
// so a newly shown mode moves at once. The flags' first motion is the front
// flag's wave, so their first step waits a whole period (web: LEAD.flag): a
// card never leaves the front in the middle of its wave.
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
  if (stimulus === 'flag' && quizOf(mode)?.race) return codes;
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
function useConveyor<T>(list: T[], on: boolean, period: number, lead = LEAD): Conveyor<T> {
  const [state, step] = useReducer(conveyorStep<T>, list, conveyorInit<T>);
  useEffect(() => {
    if (!on) return undefined;
    let id = setTimeout(function tick() {
      step();
      id = setTimeout(tick, period);
    }, lead);
    return () => clearTimeout(id);
  }, [on, period, lead]);
  return state;
}

// Where a card sits in each slot: x in units of the deck's spread (stage
// widths unless the deck says otherwise), y in stage heights.
type Slots = { x: number[]; y: number[]; rotate: string[]; scale: number[]; opacity: number[] };
const POS = [-2, -1, 0, 1, 2];
const SPREAD = 0.31;
// The flag hand is a little tighter, so its side cards stay whole (web:
// .quizzesPage__deck--flags --spread). In a wide, short stage the spread is
// capped at 62% of the stage height.
const FLAG_SPREAD = 0.27;

// A phone on its side keeps the web's base hand: smaller flags, closer
// together (.quizzesPage__flag 46cqw x 72cqh, --spread 23cqw).
const FLAG_BOX = { w: 0.54, h: 0.78 };
const FLAG_BOX_COMPACT = { w: 0.46, h: 0.72 };
const FLAG_SPREAD_COMPACT = 0.23;
const FLAT = ['0deg', '0deg', '0deg', '0deg', '0deg'];
const FLAG_SLOTS: Slots = {
  x: [-1.7, -1, 0, 1, 1.7],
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
function DeckItem({ on, pos, slots, stage, xUnit = stage.w, children }: {
  on: boolean; pos: number; slots: Slots; stage: Stage; xUnit?: number; children: (fade: Animated.Value, fill: Animated.Value) => ReactNode;
}) {
  const p = useRef(new Animated.Value(pos)).current;
  const fade = useRef(new Animated.Value(pos)).current;
  const fill = useRef(new Animated.Value(pos === 0 ? 1 : 0)).current;
  const lastPos = useRef(pos);
  useEffect(() => {
    if (pos === lastPos.current) return;
    lastPos.current = pos;
    const motion = Animated.parallel([
      Animated.timing(p, { toValue: pos, duration: 750, easing: EASE_CARD, useNativeDriver: true }),
      Animated.timing(fade, { toValue: pos, duration: 550, easing: EASE_OUT, useNativeDriver: true }),
      ...(slots === SHAPE_SLOTS ? [Animated.timing(fill, {
        toValue: pos === 0 ? 1 : 0, delay: 200, duration: 550, easing: EASE_OUT, useNativeDriver: true,
      })] : []),
    ]);
    motion.start();
    return () => motion.stop();
  }, [p, fade, fill, pos, slots]);
  // A new card is dealt in from the right (web's quizHubDeal).
  const deal = useRef(new Animated.Value(0)).current;
  const dealt = useRef(false);
  useEffect(() => {
    if (!on || dealt.current) return;
    dealt.current = true;
    Animated.timing(deal, { toValue: 1, duration: 600, delay: pos === 0 ? 70 : pos === 1 ? 140 : 0, easing: EASE_OUT, useNativeDriver: true }).start();
  }, [deal, on, pos]);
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
          opacity: fade.interpolate({ inputRange: POS, outputRange: slots.opacity }),
          transform: [
            { translateX: at(slots.x.map((v) => v * xUnit)) },
            { translateY: at(slots.y.map((v) => v * stage.h)) },
            { rotate: at(slots.rotate) },
            { scale: at(slots.scale) },
          ],
        }]}
      >
        {children(fade, fill)}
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

/**
 * A flag that waves once each time `waveKey` changes (not 0), drawn as
 * vertical strips that rise and fall in turn, the fly end swinging most
 * (web: components/ui/WavingFlag.js; the hub gives a key to the front card
 * only). The flag stays drawn under the strips, so a seam between two shows
 * the flag, never the photo. Only the front card prepares strips for its wave:
 * each holds a full copy of the flag, too many layers to keep on every card.
 */
const CLOTH_STRIPS = 14;
// The kit's cloth (quiz-kit.css: mfCloth, mfClothShade): 5px, five steps over
// 1.6s, each strip darkened in step with its swing; the stagger is counted as
// on the kit's 24-strip flag (24ms a step, styles/quiz.css), so it lasts as
// long with fewer strips.
const CLOTH_AMP = 5;
const CLOTH_STEP_MS = 320;
const CLOTH_STAGGER_MS = (24 * 23) / (CLOTH_STRIPS - 1);
const CLOTH_SWING = [0, -1, 0.8, -0.5, 0.25, 0];
const CLOTH_SHADE = [0, 0.18, 0.04, 0.12, 0.03, 0];
// CSS ease-in-out, which the kit's keyframes use for each step
const EASE_IN_OUT = Easing.bezier(0.42, 0, 0.58, 1);
// One native clock drives the entire flag. Sample each eased step once so
// the strips do not need JS timers to start or advance to the next step.
const CLOTH_MS = (CLOTH_SWING.length - 1) * CLOTH_STEP_MS + (CLOTH_STRIPS - 1) * CLOTH_STAGGER_MS;
const clothFrames = Array.from({ length: (CLOTH_SWING.length - 1) * 8 + 1 }, (_, i) => i / 8);
const clothCurve = (values: number[]) => clothFrames.map((frame) => {
  const step = Math.min(Math.floor(frame), values.length - 2);
  return values[step] + (values[step + 1] - values[step]) * EASE_IN_OUT(frame - step);
});
const clothShade = clothCurve(CLOTH_SHADE);
const clothStrips = Array.from({ length: CLOTH_STRIPS }, (_, i) => ({
  times: clothFrames.map((frame) => i * CLOTH_STAGGER_MS + frame * CLOTH_STEP_MS),
  swing: clothCurve(CLOTH_SWING).map((s) => s * (0.2 + (0.8 * i) / (CLOTH_STRIPS - 1)) * CLOTH_AMP),
}));
function WavingFlag({ code, src, maxW, maxH, radius, waveKey, front }: {
  code: string; src: number; maxW: number; maxH: number; radius: number; waveKey: number; front: boolean;
}) {
  // The base and every animated strip share one decoded native image.
  const image = useImage(flagSrc(code, src), { maxWidth: src });
  const aspect = image ? image.width / image.height : 1.5;
  const [waving, setWaving] = useState(true);
  const width = Math.min(maxW, maxH * aspect);
  const height = width / aspect;
  const wave = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (!waveKey) return undefined;
    wave.setValue(0);
    setWaving(true);
    const run = Animated.timing(wave, { toValue: CLOTH_MS, duration: CLOTH_MS, delay: 40, easing: Easing.linear, useNativeDriver: true });
    run.start(({ finished }) => {
      if (finished) setWaving(false);
    });
    return () => {
      run.stop();
      setWaving(false);
    };
  }, [waveKey, wave]);
  // Reuse the strip views and their native interpolation nodes when the
  // prepared sheet opens or the halo updates.
  const stripW = width / CLOTH_STRIPS;
  const strips = useMemo(() => image && front && waving && clothStrips.map(({ times, swing }, i) => (
    <Animated.View
      key={i}
      style={{
        position: 'absolute',
        top: 0,
        left: Math.floor(i * stripW),
        width: Math.ceil(stripW) + 1,
        height,
        overflow: 'hidden',
        borderTopLeftRadius: i === 0 ? radius : 0,
        borderBottomLeftRadius: i === 0 ? radius : 0,
        borderTopRightRadius: i === CLOTH_STRIPS - 1 ? radius : 0,
        borderBottomRightRadius: i === CLOTH_STRIPS - 1 ? radius : 0,
        transform: [{ translateY: wave.interpolate({ inputRange: times, outputRange: swing, extrapolate: 'clamp' }) }],
      }}
    >
      <Image source={image} style={{ position: 'absolute', top: 0, left: -Math.floor(i * stripW), width, height }} contentFit="cover" />
      <Animated.View style={[styles.clothShade, { opacity: wave.interpolate({ inputRange: times, outputRange: clothShade, extrapolate: 'clamp' }) }]} />
    </Animated.View>
  )), [front, waving, stripW, width, height, radius, wave, image]);
  return (
    <View style={{ width, height }}>
      <Image
        source={image}
        style={{ width, height, borderRadius: radius }}
        contentFit="cover"
      />
      {strips}
    </View>
  );
}

/**
 * The front flag's own colours, blurred, light the stage behind the hand
 * (web: .quizzesPage__ambient, blur(44px) on a box half the stage, scaled
 * 1.9, saturate(1.4)). The blur is drawn in the SVG so it spreads past the
 * flag's frame and fades out, as a CSS filter does: a blurred bitmap keeps
 * straight edges. A radial mask takes it to nothing at the stage's edges
 * (in the drawing's units, before the scale): the stage sits in a scroll
 * view, which would cut any light past them in a straight line.
 * Android caps an SVG blur at 25 device pixels, so there the picture itself
 * is tiny (20px wide): stretched, it is already a soft wash.
 */
// Blur a quarter-size surface on iOS and scale the soft result back up.
const HALO_RESOLUTION = Platform.OS === 'ios' ? 0.25 : 1;
const HALO_BLUR = 44 * HALO_RESOLUTION;
const HALO_ROOM = 2 * HALO_BLUR;
const HALO_SCALE = 1.9 / HALO_RESOLUTION;
function FlagHalo({ id, code, front, stage }: { id: number; code: string; front: boolean; stage: Stage }) {
  const o = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.timing(o, { toValue: front ? 0.24 : 0, duration: 1100, easing: Easing.bezier(0.25, 0.1, 0.25, 1), useNativeDriver: true }).start();
  }, [o, front]);
  const w = stage.w * 0.5 * HALO_RESOLUTION;
  const h = stage.h * 0.5 * HALO_RESOLUTION;
  if (w < 1 || h < 1) return null;
  const W = w + 2 * HALO_ROOM;
  const H = h + 2 * HALO_ROOM;
  return (
    <Animated.View pointerEvents="none" style={[styles.halo, { opacity: o, left: (stage.w - W) / 2, top: (stage.h - H) / 2, width: W, height: H }]}>
      <Svg width={W} height={H}>
        <Defs>
          <RadialGradient
            id={`haloFade${id}`}
            gradientUnits="userSpaceOnUse"
            cx={W / 2}
            cy={H / 2}
            rx={stage.w / (2 * HALO_SCALE)}
            ry={stage.h / (2 * HALO_SCALE)}
          >
            <Stop offset="0" stopColor="#fff" stopOpacity={1} />
            <Stop offset="0.6" stopColor="#fff" stopOpacity={1} />
            <Stop offset="1" stopColor="#fff" stopOpacity={0} />
          </RadialGradient>
          <Mask id={`haloMask${id}`}>
            <Rect x={0} y={0} width={W} height={H} fill={`url(#haloFade${id})`} />
          </Mask>
          <Filter id={`haloBlur${id}`} x="-100%" y="-100%" width="300%" height="300%">
            <FeGaussianBlur stdDeviation={HALO_BLUR} />
            <FeColorMatrix type="saturate" values={1.4} />
          </Filter>
        </Defs>
        <G mask={`url(#haloMask${id})`}>
          <SvgImage
            href={{ uri: flagSrc(code, Platform.OS === 'android' ? 20 : 80) }}
            x={HALO_ROOM}
            y={HALO_ROOM}
            width={w}
            height={h}
            preserveAspectRatio="xMidYMid slice"
            filter={`url(#haloBlur${id})`}
          />
        </G>
      </Svg>
    </Animated.View>
  );
}

/** A slow drift, each card a little out of step with its neighbours. It runs only while its preview moves. */
function Drift({ phase, on, children }: { phase: number; on: boolean; children: ReactNode }) {
  const t = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (!on) return undefined;
    const half = (to: number) => Animated.timing(t, { toValue: to, duration: 3250, easing: EASE_IN_OUT, useNativeDriver: true });
    const loop = Animated.loop(Animated.sequence([half(1), half(0)]));
    const start = setTimeout(() => loop.start(), phase * 2100);
    return () => {
      clearTimeout(start);
      loop.stop();
      t.setValue(0);
    };
  }, [t, on, phase]);
  return (
    <Animated.View style={{ transform: [{ translateY: t.interpolate({ inputRange: [0, 1], outputRange: [0, -5] }) }, { rotate: t.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '0.7deg'] }) }] }}>
      {children}
    </Animated.View>
  );
}

/** A country outline (or a state's, from `shapes`). With a stroke, the drawing gets room for it at the edges. */
export function Outline({ code, maxW, maxH, fill, stroke, shapes = SHAPES }: { code: string; maxW: number; maxH: number; fill: string; stroke?: string; shapes?: Record<string, Shape> }) {
  const shape = shapes[code];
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

type PreviewProps = { mode: string; region: string; on: boolean; stage: Stage; compact?: boolean };
type TileProps = { mode: string; size: number; color: string };

// Flags: a fanned hand on a conveyor; the side cards sit in light shade and
// stay whole inside the stage (web: styles/quiz.css, the narrow rules).
// The light lives outside the hand, so when a region deals a new hand it
// crossfades from the old front flag to the new one (web: FlagsPreview).
let haloSerial = 0;
function FlagsPreview(props: PreviewProps) {
  const [halos, setHalos] = useState<{ id: number; code: string }[]>([]);
  const onFront = useCallback((code: string) => {
    setHalos((h) => (h.length && h[h.length - 1].code === code ? h : [...h.slice(-1), { id: ++haloSerial, code }]));
  }, []);
  return (
    <>
      {halos.map((h, i) => (
        <FlagHalo key={h.id} id={h.id} code={h.code} front={props.on && i === halos.length - 1} stage={props.stage} />
      ))}
      <FlagsHand key={props.region} {...props} onFront={onFront} />
    </>
  );
}
function FlagsHand({ mode, region, on, stage, compact, onFront }: PreviewProps & { onFront: (code: string) => void }) {
  const list = useMemo(() => previewPool(mode, 'flag', region), [mode, region]);
  const deck = useConveyor(list, on, PERIOD.flag, PERIOD.flag);
  const front = deck.items.find((it) => it.pos === 0)?.value;
  useEffect(() => {
    if (front) onFront(front);
  }, [front, onFront]);
  const f = compact ? FLAG_BOX_COMPACT : FLAG_BOX;
  const box = { w: stage.w * f.w, h: stage.h * f.h };
  const spread = Math.min((compact ? FLAG_SPREAD_COMPACT : FLAG_SPREAD) * stage.w, 0.62 * stage.h);
  return (
    <>
      {deck.items.map((it) => (
        <DeckItem on={on} key={it.key} pos={it.pos} slots={FLAG_SLOTS} stage={stage} xUnit={spread}>
          {(p) => (
            <Drift phase={it.key % 3} on={on}>
              <View style={styles.flagCard}>
                <WavingFlag
                  code={it.value}
                  src={640}
                  maxW={box.w}
                  maxH={box.h}
                  radius={8}
                  front={it.pos === 0}
                  waveKey={on && it.pos === 0 ? it.key : 0}
                />
                <Animated.View style={[styles.shade, { opacity: p.interpolate({ inputRange: POS, outputRange: [0.4, 0.4, 0, 0.4, 0.4] }) }]} />
              </View>
            </Drift>
          )}
        </DeckItem>
      ))}
    </>
  );
}

// Shapes: an outline is still a mystery; the one in front fills in.
function ShapesPreview({ mode, region, on, stage }: PreviewProps) {
  const list = useMemo(() => previewPool(mode, 'outline', region), [mode, region]);
  return <OutlineDeck list={list} shapes={SHAPES} on={on} stage={stage} />;
}
// States: the outlines of the chosen country's states, its best-known one
// first and the rest dealt at random (web: StatesPreview).
function StatesPreview({ region, on, stage }: PreviewProps) {
  const list = useMemo(() => {
    const [lead, ...rest] = boardCodes(region);
    return lead ? [lead, ...shuffled(rest)] : [];
  }, [region]);
  return list.length ? <OutlineDeck list={list} shapes={STATE_SHAPES} on={on} stage={stage} /> : null;
}
function OutlineDeck({ list, shapes, on, stage }: { list: string[]; shapes: Record<string, Shape>; on: boolean; stage: Stage }) {
  const deck = useConveyor(list, on, PERIOD.outline);
  const box = { maxW: stage.w * 0.56, maxH: stage.h * 0.66 };
  return (
    <>
      {deck.items.map((it) => (
        <DeckItem on={on} key={it.key} pos={it.pos} slots={SHAPE_SLOTS} stage={stage}>
          {(_, fill) => (
            <View>
              <Outline code={it.value} shapes={shapes} {...box} fill="none" stroke="rgba(255, 255, 255, 0.85)" />
              <Animated.View style={[styles.filled, { opacity: fill }]}>
                <Outline code={it.value} shapes={shapes} {...box} fill={colors.white} stroke={colors.white} />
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
        <DeckItem on={on} key={it.key} pos={it.pos} slots={PLACE_SLOTS} stage={stage}>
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

function FlagTile({ mode, size, color }: TileProps) {
  if (quizOf(mode)?.race) return <Ionicons name="earth" size={size * 0.78} color={color} />;
  return (
    <View style={styles.tileFlag}>
      <Flag code={seededCode(mode, 'flag')} src={160} maxW={size - 2} maxH={size} radius={5} />
    </View>
  );
}
function ShapeTile({ mode, size, color }: TileProps) {
  return <Outline code={seededCode(mode, 'outline')} maxW={size} maxH={size * 0.88} fill={color} />;
}
// The default country's best-known state (web: StatesTile).
function StateTile({ mode, size, color }: TileProps) {
  const code = boardCodes(defaultRegion(mode))[0];
  return code ? <Outline code={code} shapes={STATE_SHAPES} maxW={size} maxH={size * 0.88} fill={color} /> : null;
}
// Text has no picture small enough for a row; its tile is a glyph.
function GlyphTile({ size, color }: TileProps) {
  return <Ionicons name={'text-outline' as ComponentProps<typeof Ionicons>['name']} size={size * 0.78} color={color} />;
}

type HubView = { Preview: ComponentType<PreviewProps>; Tile: ComponentType<TileProps> };
// A new region deals a new hand: the preview is made again (web: byRegion).
const byRegion = (Inner: ComponentType<PreviewProps>) => function ByRegion(props: PreviewProps) {
  return <Inner key={props.region} {...props} />;
};
const VIEWS: Record<string, HubView> = {
  flag: { Preview: FlagsPreview, Tile: FlagTile },
  outline: { Preview: byRegion(ShapesPreview), Tile: ShapeTile },
  text: { Preview: byRegion(TextPreview), Tile: GlyphTile },
};
const POOL_VIEWS: Record<string, HubView> = {
  capitals: { Preview: byRegion(CapitalsPreview), Tile: ({ size, color }) => <Ionicons name="location-sharp" size={size * 0.78} color={color} /> },
  board: { Preview: byRegion(StatesPreview), Tile: StateTile },
};
function hubView(mode: string): HubView {
  const spec = quizOf(mode);
  return POOL_VIEWS[spec?.pool ?? ''] ?? VIEWS[spec?.stimulus ?? ''] ?? VIEWS.text;
}

/** The mode's tile for a row or the sheet's head. */
export const HubTile = memo(function HubTile(props: TileProps) {
  const { Tile } = hubView(props.mode);
  return <Tile {...props} />;
});

/**
 * The shown mode's preview (in the sheet or the panel): fills its stage and
 * moves while `on`. It follows the stage's size, also while the text under it
 * eases. A new region deals a new hand. `compact`: the smaller flag hand of a
 * phone on its side.
 */
export const HubPreview = memo(function HubPreview({ mode, region, on, compact = false }: { mode: string; region: string; on: boolean; compact?: boolean }) {
  const [stage, setStage] = useState<Stage | null>(null);
  const { Preview } = hubView(mode);
  return (
    <View style={StyleSheet.absoluteFill} onLayout={(e) => setStage({ w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height })}>
      {stage && <Preview key={mode} mode={mode} region={region} on={on} stage={stage} compact={compact} />}
    </View>
  );
});

const styles = StyleSheet.create({
  item: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center' },
  flagCard: {
    shadowColor: colors.black,
    shadowOffset: { width: 0, height: 16 },
    shadowOpacity: 0.55,
    shadowRadius: 14,
  },
  shade: { ...StyleSheet.absoluteFill, borderRadius: 8, backgroundColor: colors.black },
  // a strip's fold in shadow as it swings (web: the kit's mf-cloth__strip::after)
  clothShade: { ...StyleSheet.absoluteFill, backgroundColor: colors.black },
  halo: { position: 'absolute', transform: [{ scale: HALO_SCALE }] },
  filled: {
    ...StyleSheet.absoluteFill,
    shadowColor: colors.black,
    shadowOffset: { width: 0, height: 14 },
    shadowOpacity: 0.55,
    shadowRadius: 22,
  },
  place: { alignItems: 'center' },
  placeFlag: {
    shadowColor: colors.black,
    shadowOffset: { width: 0, height: 12 },
    shadowOpacity: 0.55,
    shadowRadius: 18,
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
