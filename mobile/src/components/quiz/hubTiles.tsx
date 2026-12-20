/**
 * Live previews for the quiz hub (web: components/quiz/hubPreviews.js).
 * A mode gets the view made for its pool (capitals), else the one for its stimulus kind (the
 * flag hand, the outlines), so a new mode of a known kind needs nothing here.
 * test/mobileQuizHub.test.js fails when an enabled mode's kind has no renderer.
 */
import { memo, useCallback, useEffect, useMemo, useReducer, useRef, useState, type ComponentType, type ReactNode } from 'react';
import { Animated, Easing, Platform, StyleSheet, Text, View } from 'react-native';
import { Image, useImage } from 'expo-image';
import Svg, { Defs, FeColorMatrix, FeGaussianBlur, Filter, G, Image as SvgImage, Mask, Path, RadialGradient, Rect, Stop } from 'react-native-svg';
import shapesData from '@modes/shapes.json';
import stateShapesData from '@modes/states/shapes.json';
import { QUIZ_COUNTRIES } from '@shared/modes/data/countries';
import { generateRounds } from '@shared/modes/rounds';
import { flagWave, FLAG_WAVE_MS } from '@shared/modes/flagWave';
import { flagSrc, quizOf } from '@shared/modes/client';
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

// A stable first example for each mode, favoring compact outlines.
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

// Neighbouring strips meet at the same height and shade. Sample the
// shared wave once so translation, shear and light run on one native clock.
const CLOTH_STRIPS = 14;
const clothTimes = Array.from({ length: FLAG_WAVE_MS / 50 + 1 }, (_, i) => i * 50);
const clothEdges = Array.from({ length: CLOTH_STRIPS + 1 }, (_, i) =>
  clothTimes.map((ms) => flagWave(i / CLOTH_STRIPS, ms)));
const clothStrips = Array.from({ length: CLOTH_STRIPS }, (_, i) => {
  const left = clothEdges[i];
  const right = clothEdges[i + 1];
  return {
    center: left.map(({ y }, j) => (y + right[j].y) / 2),
    skew: left.map(({ y }, j) => `${Math.atan((right[j].y - y) * CLOTH_STRIPS)}rad`),
  };
});
const EASE_IN_OUT = Easing.bezier(0.42, 0, 0.58, 1);

function WavingFlag({ code, src, maxW, maxH, radius, waveKey, front, position }: {
  code: string; src: number; maxW: number; maxH: number; radius: number; waveKey: number; front: boolean; position: Animated.Value;
}) {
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
    const run = Animated.timing(wave, { toValue: FLAG_WAVE_MS, duration: FLAG_WAVE_MS, delay: 40, easing: Easing.linear, useNativeDriver: true });
    run.start(({ finished }) => {
      if (finished) setWaving(false);
    });
    return () => {
      run.stop();
      setWaving(false);
    };
  }, [waveKey, wave]);

  // Keep the side card's dimming attached to the cloth as it comes forward.
  // A single image replaces the strips when flat, never underneath them.
  const picture = useMemo(() => {
    if (!image) return null;
    const dim = position.interpolate({ inputRange: POS, outputRange: [0.4, 0.4, 0, 0.4, 0.4] });
    const flag = (left: number, folds?: ReactNode) => (
      <View style={{ position: 'absolute', left: -left, width, height, borderRadius: radius, overflow: 'hidden' }}>
        <Image source={image} style={StyleSheet.absoluteFill} contentFit="cover" />
        {/* Follow Nepal's transparent cutout instead of shading a rectangle. */}
        {code === 'NP' ? (
          <Animated.View style={[StyleSheet.absoluteFill, { opacity: dim }]}>
            <Image source={image} style={StyleSheet.absoluteFill} tintColor={colors.black} contentFit="cover" />
          </Animated.View>
        ) : (
          <>
            <Animated.View style={[StyleSheet.absoluteFill, { opacity: dim, backgroundColor: colors.black }]} />
            {folds}
          </>
        )}
      </View>
    );
    if (!front || !waving) return flag(0);
    const stripW = width / CLOTH_STRIPS;
    // Bleed one pixel on both sides to cover rounding at the clip edges
    // without moving the centre of the shear.
    const bleed = StyleSheet.hairlineWidth;
    const shades = clothEdges.map((edge) => wave.interpolate({ inputRange: clothTimes, outputRange: edge.map((p) => p.shade) }));
    return clothStrips.map(({ center, skew }, i) => (
      <Animated.View
        key={i}
        style={{
          position: 'absolute',
          left: i * stripW - bleed,
          width: stripW + 2 * bleed,
          height,
          overflow: 'hidden',
          transform: [
            { translateY: wave.interpolate({ inputRange: clothTimes, outputRange: center.map((y) => y * width) }) },
            { skewY: wave.interpolate({ inputRange: clothTimes, outputRange: skew }) },
          ],
        }}
      >
        {flag(i * stripW - bleed, (
          <View style={{ position: 'absolute', left: i * stripW - 2 * bleed, width: stripW + 4 * bleed, height }}>
            <Animated.View style={[styles.foldLeft, { opacity: shades[i] }]} />
            <Animated.View style={[styles.foldRight, { opacity: shades[i + 1] }]} />
          </View>
        ))}
      </Animated.View>
    ));
  }, [code, front, waving, width, height, radius, wave, image, position]);
  return <View style={{ width, height }}>{picture}</View>;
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
                  position={p}
                  front={it.pos === 0}
                  waveKey={on && it.pos === 0 ? it.key : 0}
                />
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

type HubView = { Preview: ComponentType<PreviewProps> };
// A new region deals a new hand: the preview is made again (web: byRegion).
const byRegion = (Inner: ComponentType<PreviewProps>) => function ByRegion(props: PreviewProps) {
  return <Inner key={props.region} {...props} />;
};
const VIEWS: Record<string, HubView> = {
  flag: { Preview: FlagsPreview },
  outline: { Preview: byRegion(ShapesPreview) },
  text: { Preview: byRegion(TextPreview) },
};
const POOL_VIEWS: Record<string, HubView> = {
  capitals: { Preview: byRegion(CapitalsPreview) },
  board: { Preview: byRegion(StatesPreview) },
};
function hubView(mode: string): HubView {
  const spec = quizOf(mode);
  return POOL_VIEWS[spec?.pool ?? ''] ?? VIEWS[spec?.stimulus ?? ''] ?? VIEWS.text;
}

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
  foldLeft: { ...StyleSheet.absoluteFill, backgroundImage: 'linear-gradient(to right, black, transparent)' },
  foldRight: { ...StyleSheet.absoluteFill, backgroundImage: 'linear-gradient(to left, black, transparent)' },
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
});
