// What the Quizzes page shows of each quiz mode: a live Preview for the card
// (props: mode, region, on — `on` while it is the shown mode; a new region
// deals a new hand, see byRegion) and a small Tile for the list (props: mode).
// hubView(spec) picks, in order: a view made for the mode's pool (the
// languages chat), one made for its stimulus kind (the flag hand, the
// outlines), else the generic view, which previews the mode's own rounds
// through ModeStimulus (the game's renderer). So every mode shows its real
// content with no entry here; an entry is only for a nicer custom look.

import { useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from 'react';
import { IoEarth, IoGridOutline, IoImageOutline, IoLanguageOutline, IoLocationSharp, IoTextOutline } from 'react-icons/io5';
import { generateRounds } from '../../shared/modes/rounds.js';
import nameFromCode from '../utils/nameFromCode';
import ModeStimulus from '../modes/ModeStimulus';
import WavingFlag from '../ui/WavingFlag';
import { QUIZ_COUNTRIES } from '../../shared/modes/data/countries.js';
import { QUIZ_LANGUAGES } from '../../shared/modes/data/languages.js';
import { flagSrc, quizOf } from '../modes/quizClient';
import { defaultRegion } from '../../shared/modes/client.js';
import { loadShapes, shapeFor, shapesData } from '../modes/loadShapes';

const inRegion = (c, region) => region === 'all' || c.continent === region;
const countriesIn = (stimulus, region) => QUIZ_COUNTRIES.filter((c) => inRegion(c, region) && (stimulus !== 'outline' || c.shapeOk));

// A preview steps every PERIOD ms while its mode is selected, the first time
// after LEAD ms, so a newly selected mode moves at once. The flags' first
// motion is the front flag's wave (about 2.15s), so their first step waits a
// whole period: a card never leaves the front in the middle of its wave.
const PERIOD = { flag: 2200, outline: 2600, text: 3400, rounds: 2600 };
const LEAD = { flag: PERIOD.flag, outline: 1200, text: 500, rounds: 1200 };

function shuffled(list) {
  const a = list.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// Recognisable countries first: the big ones, unless the region has too few.
// The mode's tile leads when the region has it, so the preview opens on the
// picture its row shows.
function previewPool(mode, stimulus, region) {
  const all = countriesIn(stimulus, region);
  const big = all.filter((c) => c.tier === 1);
  const pool = big.length >= 6 ? big : all.filter((c) => c.tier <= 2);
  const codes = shuffled((pool.length >= 3 ? pool : all).map((c) => c.code));
  if (stimulus === 'flag' && quizOf(mode)?.race) return codes;
  const lead = codes.indexOf(seededCode(mode, stimulus));
  if (lead > 0) [codes[0], codes[lead]] = [codes[lead], codes[0]];
  return codes;
}

// While `on`: calls `step` after `lead` ms, then every `ms`.
function useCycle(on, ms, lead, step) {
  const stepRef = useRef(step);
  stepRef.current = step;
  useEffect(() => {
    if (!on) return undefined;
    let id = setTimeout(function tick() {
      stepRef.current();
      id = setTimeout(tick, ms);
    }, lead);
    return () => clearTimeout(id);
  }, [on, ms, lead]);
}

// A five-slot conveyor: -2 (gone left), -1, 0 (front), 1, 2 (waiting right).
// Items keep their key while they move, so CSS transitions carry each card
// from slot to slot; one leaves on the left as one arrives on the right.
let itemSerial = 0;
function conveyorInit(list) {
  return { list, front: 0, items: [-1, 0, 1, 2].map((pos) => ({ key: ++itemSerial, code: list[(pos + list.length) % list.length], pos })) };
}
function conveyorStep(s) {
  const front = (s.front + 1) % s.list.length;
  const items = s.items.map((it) => ({ ...it, pos: it.pos - 1 })).filter((it) => it.pos >= -2);
  items.push({ key: ++itemSerial, code: s.list[(front + 2) % s.list.length], pos: 2 });
  return { ...s, front, items };
}

function useConveyor(list, on, period, lead) {
  const [state, step] = useReducer(conveyorStep, list, conveyorInit);
  useCycle(on, period, lead, step);
  return state;
}

function Deck({ state, kind, render }) {
  return (
    <div className={`quizzesPage__deck quizzesPage__deck--${kind}`}>
      {state.items.map((it) => (
        <div key={it.key} className="quizzesPage__item" data-pos={it.pos} style={{ '--phase': it.key % 3 }}>{render(it.code, it)}</div>
      ))}
    </div>
  );
}

// A new region deals a new hand: the preview is made again (its conveyor
// starts over with the region's own list).
const byRegion = (Inner) => function ByRegion(props) {
  return <Inner key={props.region} {...props} />;
};

// The flag hand, and behind it the front flag's own colours, blurred, as the
// stage's light. The light lives outside the hand, so when a region deals a
// new hand it crossfades from the old front flag to the new one (the hand
// itself is made again).
let haloSerial = 0;
function FlagsPreview(props) {
  const [halos, setHalos] = useState([]);
  const onFront = useCallback((code) => {
    setHalos((h) => (h.length && h[h.length - 1].code === code ? h : [...h.slice(-2), { id: ++haloSerial, code }]));
  }, []);
  return (
    <>
      {halos.map((h, i) => (
        <img key={h.id} className={`quizzesPage__ambient${i === halos.length - 1 ? ' quizzesPage__ambient--on' : ''}`} src={flagSrc(h.code, 80)} alt="" aria-hidden="true" />
      ))}
      <FlagsHand key={props.region} {...props} onFront={onFront} />
    </>
  );
}
function FlagsHand({ mode, region, on, onFront }) {
  const list = useMemo(() => previewPool(mode, 'flag', region), [mode, region]);
  const deck = useConveyor(list, on, PERIOD.flag, LEAD.flag);
  const front = deck.items.find((it) => it.pos === 0)?.code;
  useEffect(() => { if (front) onFront(front); }, [front, onFront]);
  return (
    <>
      <Deck state={deck} kind="flags" render={(code, it) => (
        // only the front card waves, once, as it gets there; any card ripples under the mouse
        <span className="quizzesPage__drift"><WavingFlag className="quizzesPage__flag" src={flagSrc(code, 640)} wave={it.pos === 0 ? it.key : 0} /></span>
      )} />
    </>
  );
}

function Outline({ code, path }) {
  const shape = shapeFor(code, path);
  if (!shape) return null;
  return (
    <svg className="quizzesPage__shape" viewBox={shape.viewBox} aria-hidden="true">
      <path d={shape.d} fillRule="evenodd" />
    </svg>
  );
}

// shapes.json (or another outline file), loaded once per page (loadShapes
// caches it): its data once there, else null.
function useShapes(path) {
  const [data, setData] = useState(() => shapesData(path));
  useEffect(() => {
    if (data) return undefined;
    let live = true;
    loadShapes(path).then((d) => { if (live) setData(d); }).catch(() => {});
    return () => { live = false; };
  }, [data, path]);
  return data;
}

export function SmallNationExamples({ lang }) {
  const ready = useShapes();
  return ready ? (
    <div className="quizzesPage__smallExamples">
      {['GM', 'FJ'].map((code) => (
        <div key={code}><Outline code={code} />{nameFromCode(code, lang)}</div>
      ))}
    </div>
  ) : null;
}

// Keyed by region by the caller, like the flags.
function ShapesPreview({ mode, region, on }) {
  const ready = useShapes();
  const list = useMemo(() => previewPool(mode, 'outline', region), [mode, region, ready]); // eslint-disable-line react-hooks/exhaustive-deps
  const deck = useConveyor(list, on, PERIOD.outline, LEAD.outline);
  return ready ? <Deck state={deck} kind="shapes" render={(code) => <Outline code={code} />} /> : null;
}

// States: the outlines of the chosen country's states. The file holds eight
// a board, its best known first; that one leads, the rest are dealt at
// random. The deck mounts once the file is there, so its hand is the board's.
const STATE_SHAPES = '/modes/states/shapes.json';
const boardCodes = (data, region) => Object.keys(data?.shapes || {}).filter((c) => c.startsWith(`${region}-`));
function StatesPreview({ region, on }) {
  const data = useShapes(STATE_SHAPES);
  return data ? <StatesDeck data={data} region={region} on={on} /> : null;
}
function StatesDeck({ data, region, on }) {
  const list = useMemo(() => {
    const [lead, ...rest] = boardCodes(data, region);
    return lead ? [lead, ...shuffled(rest)] : [''];
  }, [data, region]);
  const deck = useConveyor(list, on, PERIOD.outline, LEAD.outline);
  return <Deck state={deck} kind="shapes" render={(code) => <Outline code={code} path={STATE_SHAPES} />} />;
}
// The row's tile: the default country's best-known state.
function StatesTile({ mode }) {
  const code = boardCodes(useShapes(STATE_SHAPES), defaultRegion(mode))[0];
  return code ? <Outline code={code} path={STATE_SHAPES} /> : null;
}

// One sentence of each sample, never a paragraph.
function firstSentence(text) {
  // A stop ends the sentence when a space follows; CJK stops always do.
  const m = /^.+?(?:[.!?।۔։።;:؛](?=\s|$)|[。！？])/u.exec(text);
  let s = m ? m[0] : text;
  if (s.length > 80) {
    const cut = s.lastIndexOf(' ', 78);
    s = `${s.slice(0, cut > 30 ? cut : 78)}…`;
  }
  return s;
}

// Words land one by one; a segmenter keeps Thai, Japanese and Chinese words
// whole. Opacity only, so shaping, line breaks and RTL order stay native.
function words(text, lang) {
  if (typeof Intl === 'undefined' || !Intl.Segmenter) return [text];
  try {
    return Array.from(new Intl.Segmenter(lang, { granularity: 'word' }).segment(text), (s) => s.segment);
  } catch {
    return [text];
  }
}

function Bubble({ msg, isNew }) {
  const ref = useRef(null);
  // A wrapped bubble keeps its max width; shrink it to its widest line like
  // a real chat bubble.
  useLayoutEffect(() => {
    const b = ref.current;
    let live = true;
    const hug = () => {
      if (!live) return;
      b.style.width = '';
      const range = document.createRange();
      range.selectNodeContents(b);
      const rects = Array.from(range.getClientRects());
      if (!rects.length) return;
      // rects carry the pop-in's scale; measure in layout pixels
      const scale = b.getBoundingClientRect().width / b.offsetWidth || 1;
      const w = (Math.max(...rects.map((r) => r.right)) - Math.min(...rects.map((r) => r.left))) / scale;
      const cs = getComputedStyle(b);
      b.style.width = `${Math.ceil(w + parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight) + 1)}px`;
    };
    hug();
    document.fonts?.ready.then(hug);
    return () => { live = false; };
  }, []);
  let k = 0;
  return (
    <p ref={ref} className={`quizzesPage__bubble quizzesPage__bubble--${msg.side}${isNew ? ' quizzesPage__bubble--new' : ''}`} lang={msg.lang} dir="auto">
      {msg.words.map((w, j) => (/\S/.test(w)
        ? <span key={j} className="quizzesPage__word" style={{ animationDelay: `${0.22 + 0.05 * k++}s` }}>{w}</span>
        : w))}
    </p>
  );
}

let msgSerial = 0;
function LanguagesPreview({ on }) {
  const samples = useMemo(() => shuffled(QUIZ_LANGUAGES).map((l) => ({ lang: l.id, text: firstSentence(l.text) })), []);
  const make = (i) => {
    const s = samples[i % samples.length];
    return { key: ++msgSerial, lang: s.lang, words: words(s.text, s.lang), side: i % 2 ? 'r' : 'l' };
  };
  const [chat, setChat] = useState(() => ({ next: 3, msgs: [make(0), make(1), make(2)] }));
  const threadRef = useRef(null);
  useCycle(on, PERIOD.text, LEAD.text, () => setChat((c) => ({ next: c.next + 1, msgs: [...c.msgs.slice(-5), make(c.next)] })));
  // FLIP: the new bubble lands at the bottom and the thread slides up by its
  // height, instead of every bubble jumping. (The thread hangs from its
  // bottom edge, so the bubble dropped at the top moves nothing.)
  useLayoutEffect(() => {
    const el = threadRef.current;
    if (!el || chat.next === 3) return;
    const grew = el.lastElementChild.offsetHeight + parseFloat(getComputedStyle(el).rowGap || 0);
    el.style.transition = 'none';
    el.style.transform = `translateY(${grew}px)`;
    el.getBoundingClientRect();
    el.style.transition = '';
    el.style.transform = '';
  }, [chat.next]);
  return (
    <div ref={threadRef} className="quizzesPage__thread">
      {chat.msgs.map((m, i) => <Bubble key={m.key} msg={m} isNew={i === chat.msgs.length - 1} />)}
    </div>
  );
}

// Capitals: each name under its country's flag. No cards: a name is not an
// object, the flag is.
function CapitalsPreview({ mode, region, on }) {
  const rounds = useMemo(() => {
    try { return generateRounds({ mode, count: 8, region }); } catch { return []; }
  }, [mode, region]);
  const deck = useConveyor(rounds.length ? rounds.map((_, i) => i) : [0], on, PERIOD.rounds, LEAD.rounds);
  if (!rounds.length) return null;
  return (
    <Deck
      state={deck}
      kind="capitals"
      render={(i) => (
        <div className="quizzesPage__place">
          <img className="quizzesPage__placeFlag" src={flagSrc(rounds[i].country, 320)} alt="" draggable={false} decoding="async" />
          <span className="quizzesPage__placeName">{rounds[i].text}</span>
        </div>
      )}
    />
  );
}

// Any mode: a conveyor of its own rounds, drawn by the game's renderer.
// Manifest modes whose items are not loaded preview nothing (yet).
function RoundsPreview({ mode, region, on }) {
  const spec = quizOf(mode);
  const rounds = useMemo(() => {
    try { return generateRounds({ mode, count: 8, region }); } catch { return []; }
  }, [mode, region]);
  const deck = useConveyor(rounds.length ? rounds.map((_, i) => i) : [0], on, PERIOD.rounds, LEAD.rounds);
  if (!rounds.length) return null;
  return (
    <Deck
      state={deck}
      kind="rounds"
      render={(i) => <div className="quizzesPage__sample"><ModeStimulus quiz={spec} location={rounds[i]} /></div>}
    />
  );
}

// A tile is the mode's own content where it is a picture, seeded by the mode
// id (two flag modes do not share a tile); else an icon for its kind. An
// outline tile is a country about as wide as it is tall (a sliver of Chile
// reads as nothing at tile size); shapes must be loaded for that.
function seededCode(mode, stimulus) {
  let pool = QUIZ_COUNTRIES.filter((c) => c.tier === 1 && (stimulus !== 'outline' || c.shapeOk));
  if (stimulus === 'outline') {
    const squat = pool.filter((c) => {
      const [, , w, h] = (shapeFor(c.code)?.viewBox || '').split(' ').map(Number);
      return w / h > 0.75 && w / h < 1.6;
    });
    if (squat.length) pool = squat;
  }
  let h = 0;
  for (const ch of String(mode)) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return pool[h % pool.length]?.code || 'BR';
}
function FlagTile({ mode }) {
  if (quizOf(mode)?.race) return <IoEarth />;
  return <img src={flagSrc(seededCode(mode, 'flag'), 80)} alt="" draggable={false} />;
}
function ShapeTile({ mode }) {
  return useShapes() ? <Outline code={seededCode(mode, 'outline')} /> : null;
}
function LanguageTile() {
  return <IoLanguageOutline />;
}
const KIND_ICONS = { text: IoTextOutline, image: IoImageOutline };
function KindTile({ mode }) {
  const Icon = KIND_ICONS[quizOf(mode)?.stimulus] || IoGridOutline;
  return <Icon />;
}

const POOL_VIEWS = {
  languages: { Preview: byRegion(LanguagesPreview), Tile: LanguageTile },
  capitals: { Preview: byRegion(CapitalsPreview), Tile: IoLocationSharp },
  board: { Preview: byRegion(StatesPreview), Tile: StatesTile },
};
const KIND_VIEWS = {
  flag: { Preview: FlagsPreview, Tile: FlagTile },
  outline: { Preview: byRegion(ShapesPreview), Tile: ShapeTile },
};
const GENERIC = { Preview: byRegion(RoundsPreview), Tile: KindTile };
export function hubView(spec) {
  return POOL_VIEWS[spec?.pool] || KIND_VIEWS[spec?.stimulus] || GENERIC;
}
