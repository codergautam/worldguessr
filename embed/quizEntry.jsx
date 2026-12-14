// The quiz round screens for the mobile app: the kit's QuizFind / QuizGame
// (the same ones web mounts in components/quiz/KitRounds.js) in one page the
// app loads in a WebView. The hub is native; this page is one run. The host
// sends { mode, region, islands, lang, volume, bests } and keeps what a run
// leaves behind: the best score, the storeGame save, the ad between runs.

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { QuizFind, QuizGame } from '@mapfinder/quiz-kit';
// TEMPORARY (globe frame-rate diagnosis): the probe times the map's own render.
import { Map as GlMap } from 'maplibre-gl';
// MapLibre, the kit's screens, its theme, then WG's sheet last. Web's order
// is not the same (pages/_app.js loads WG's sheet before the kit's), so an
// override in styles/quiz.css must outrank the kit's rule to work on web;
// here it would win by its place alone.
import maplibreCss from 'maplibre-gl/dist/maplibre-gl.css';
import kitCss from '@mapfinder/quiz-kit/quiz-kit.css';
import themeCss from '@mapfinder/quiz-kit/themes/mapfinder.css';
import quizCss from '@/styles/quiz.css';
// Everything the globe fetches ships in the page, so a run needs the network
// for map tiles and flags only.
import workerSrc from 'text:node_modules/maplibre-gl/dist/maplibre-gl-worker.mjs';
import countriesJson from 'text:public/modes/countries.json';
import shapesJson from 'text:public/modes/shapes.json';
// The States boards, one file per country (web fetches /modes/states/<cc>.json).
import boardUS from 'text:public/modes/states/us.json';
import boardCA from 'text:public/modes/states/ca.json';
import boardMX from 'text:public/modes/states/mx.json';
import boardBR from 'text:public/modes/states/br.json';
import boardGB from 'text:public/modes/states/gb.json';
import boardDE from 'text:public/modes/states/de.json';
import boardFR from 'text:public/modes/states/fr.json';
import boardES from 'text:public/modes/states/es.json';
import boardIT from 'text:public/modes/states/it.json';
import boardNL from 'text:public/modes/states/nl.json';
import boardIN from 'text:public/modes/states/in.json';
import boardAU from 'text:public/modes/states/au.json';
import pinPng from '../public/src-v2.png';
import lexendLatin from '../public/fonts/lexend-latin.woff2';
import lexendLatinExt from '../public/fonts/lexend-latin-ext.woff2';
import rubikCyrillic from '../public/fonts/rubik-cyrillic.woff2';
import rubikCyrillicExt from '../public/fonts/rubik-cyrillic-ext.woff2';
import { useTranslation } from '@/components/useTranslations';
import nameFromCode from '@/components/utils/nameFromCode';
import { cityIntel } from '@/components/quiz/cityIntel';
import { translatedHost } from '@/components/quiz/translatedHost';
import PartyQuizRenderer from '@/components/quiz/PartyQuizRenderer';
// Facts and capital names in the player's language (web loads them from
// /modes/facts/<lang>.json); parsed only for the run's language.
import factsDe from 'text:public/modes/facts/de.json';
import factsEs from 'text:public/modes/facts/es.json';
import factsFr from 'text:public/modes/facts/fr.json';
import factsRu from 'text:public/modes/facts/ru.json';
import { countriesUrlFor, defaultRegion, flagSrc, isFindMode, quizOf } from '@/shared/modes/client';
import { bestId, isBetter, runBody } from '@/shared/modes/run';
import { INBOUND, OUTBOUND, APPLY_FN } from '@/shared/embed/protocol';

// The page's audio session mixes with the app's music instead of interrupting
// it (WebKit; see embed/shims/audio.js). Set before the kit's tones make a context.
try { if (navigator.audioSession) navigator.audioSession.type = 'ambient'; } catch (e) {}

const blobUrl = (text, type) => URL.createObjectURL(new Blob([text], { type }));
const WORKER_URL = blobUrl(workerSrc, 'text/javascript');
const COUNTRIES_URL = blobUrl(countriesJson, 'application/json');
const SHAPES_URL = blobUrl(shapesJson, 'application/json');
// A run makes a blob URL for its own country's board only, once.
const FACTS = { de: factsDe, es: factsEs, fr: factsFr, ru: factsRu };
const factsParsed = {};
const factsFor = (lang) => {
  const k = String(lang || '').slice(0, 2);
  if (!(k in factsParsed)) {
    try { factsParsed[k] = FACTS[k] ? JSON.parse(FACTS[k]) : null; } catch (e) { factsParsed[k] = null; }
  }
  return factsParsed[k];
};
const BOARDS = { US: boardUS, CA: boardCA, MX: boardMX, BR: boardBR, GB: boardGB, DE: boardDE, FR: boardFR, ES: boardES, IT: boardIT, NL: boardNL, IN: boardIN, AU: boardAU };
const boardUrls = {};
const boardUrl = (region) => {
  if (!boardUrls[region]) boardUrls[region] = blobUrl(BOARDS[region] || '{}', 'application/json');
  return boardUrls[region];
};

// A safe-area edge: the WebView's env() inset or the host's (--wg-inset-*,
// set in applyInbound), whichever is larger. Some Android WebViews report
// env() as 0 under edge-to-edge; with no host value this is env() alone.
const inset = (side, min) => `max(${min}px, env(safe-area-inset-${side}, 0px), var(--wg-inset-${side}, 0px))`;

// The WebView has no globals.scss. Match its Lexend faces, including Rubik for Cyrillic.
const face = (src, range) =>
  `@font-face{font-family:Lexend;font-weight:100 900;src:url(${src}) format("woff2");unicode-range:${range}}`;
const style = document.createElement('style');
style.textContent =
  face(rubikCyrillic, 'U+0301,U+0400-045F,U+0490-0491,U+04B0-04B1,U+2116') +
  face(rubikCyrillicExt, 'U+0460-052F,U+1C80-1C8A,U+20B4,U+2DE0-2DFF,U+A640-A69F,U+FE2E-FE2F') +
  face(lexendLatinExt, 'U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF') +
  face(lexendLatin, 'U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD') +
  maplibreCss + kitCss + themeCss + quizCss +
  'html,body,#root{height:100%;margin:0;padding:0;background:#000;overflow:hidden;}' +
  // The page is full screen in the app, so the top safe-area inset is real
  // here (on web it is 0). Under 1000px wide the chip's and the Find and
  // Capitals cards' tops are web's (.wg-quiz-stage, styles/quiz.css), which
  // add this inset: the chip is level with the native Back button and the
  // card starts under that row. The native Back button ends 52px under the
  // inset (web's ends at 45px), so the app's cards start 8px under it.
  '@media (max-width:999px) and (min-height:500.02px),(max-width:540px){.wg-quiz-stage .mf-quiz--find .mf-card.mf-find,.wg-quiz-stage .mf-quiz--capitals .mf-card.mf-mission{top:calc(' + inset('top', 0) + ' + 60px);}}' +
  // Landscape phones: the chip sits inside the right safe area, so the cards
  // keep that much more room on each side. Never wider than web's 11.5rem.
  '@media (max-height:500px){.mf-quiz{--mf-corner-w:max(11.5rem, calc(' + inset('right', 16) + ' + 9.5rem));}}' +
  // The kit's chip, landscape cards and side facts card read env() alone.
  // The host's inset keeps them clear of the bars where env() is 0; the chip
  // moves in by the same inset that --mf-corner-w above sets aside for it.
  '.mf-quiz__chip{right:' + inset('right', 16) + ';}' +
  '@media (max-height:500px){.mf-quiz--find .mf-card.mf-find,.mf-quiz--capitals .mf-card.mf-mission{top:' + inset('top', 8) + ';}}' +
  // The side facts card (landscape phones) ends above the home indicator. Its
  // box has a top and a bottom, so 100% follows the new bottom.
  '.mf-facts--side{bottom:' + inset('bottom', 12) + ';left:' + inset('left', 12) + ';}' +
  '.mf-facts--side .mf-facts__card{max-height:100%;}' +
  // The end cards (the summary, a picked round's card, the race recap) start
  // under the band the native X sits in, as the round's cards do, and keep
  // clear of the system bars. They scroll inside their box.
  '.mf-summary,.mf-recapdock{padding:calc(' + inset('top', 8) + ' + var(--mf-band,56px)) ' + inset('right', 16) + ' ' + inset('bottom', 16) + ' ' + inset('left', 16) + ';}' +
  '@media (min-width:640px){.mf-summary,.mf-recapdock{padding-right:32px;padding-bottom:' + inset('bottom', 32) + ';padding-left:' + inset('left', 32) + ';}}' +
  '@media (max-height:500px){.mf-recapdock{padding-bottom:' + inset('bottom', 12) + ';}}' +
  '.mf-facts--sheet{bottom:' + inset('bottom', 12) + ';}';
document.head.appendChild(style);

const LANGS = ['en', 'es', 'fr', 'de', 'ru'];

function postOut(msg) {
  try {
    if (!window.ReactNativeWebView) return false;
    window.ReactNativeWebView.postMessage(JSON.stringify(msg));
    return true;
  } catch (e) {}
  return false;
}

// TEMPORARY (globe frame-rate diagnosis): the host asks for it in a dev build.
// Every 2 seconds it reports how long each part of a frame took. It changes
// nothing on screen.
function startProbe() {
  const now = () => performance.now();
  const n = { frames: 0, slow: 0, worst: 0, worstRender: 0, renders: 0, renderMs: 0, renderMax: 0, texN: 0, texMs: 0, finN: 0, finMs: 0, moves: 0, moveMs: 0, touches: 0, frameRender: 0 };
  let map = null;
  let gl = null;
  const hook = (m) => {
    map = m;
    gl = m.painter && m.painter.context && m.painter.context.gl;
    if (gl) {
      ['texImage2D', 'texSubImage2D'].forEach((name) => {
        const real = gl[name];
        gl[name] = function () {
          const t = now();
          const out = real.apply(this, arguments);
          n.texN += 1;
          n.texMs += now() - t;
          return out;
        };
      });
    }
    const fire = m.fire;
    m.fire = function (e) {
      if ((typeof e === 'string' ? e : e && e.type) !== 'move') return fire.apply(this, arguments);
      const t = now();
      const out = fire.apply(this, arguments);
      n.moves += 1;
      n.moveMs += now() - t;
      return out;
    };
  };
  const render = GlMap.prototype._render;
  GlMap.prototype._render = function () {
    if (map !== this) hook(this);
    const t = now();
    const out = render.apply(this, arguments);
    const ms = now() - t;
    n.renders += 1;
    n.renderMs += ms;
    n.renderMax = Math.max(n.renderMax, ms);
    n.frameRender += ms;
    // Every 8th frame, wait for the graphics chip to finish: its real cost.
    if (gl && n.renders % 8 === 0) {
      const f = now();
      gl.finish();
      n.finN += 1;
      n.finMs += now() - f;
    }
    return out;
  };
  window.addEventListener('touchmove', () => { n.touches += 1; }, { passive: true, capture: true });
  let last = now();
  const tick = (t) => {
    const gap = t - last;
    last = t;
    n.frames += 1;
    if (gap > 20) n.slow += 1;
    if (gap > n.worst) {
      n.worst = gap;
      n.worstRender = n.frameRender;
    }
    n.frameRender = 0;
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
  const r1 = (x) => Math.round(x * 10) / 10;
  setInterval(() => {
    const c = document.querySelector('.maplibregl-canvas');
    postOut({
      type: 'DEBUG',
      fps: n.frames / 2,
      slow: n.slow,
      worst: Math.round(n.worst),
      worstRender: Math.round(n.worstRender),
      renders: n.renders,
      renderAvg: r1(n.renderMs / (n.renders || 1)),
      renderMax: Math.round(n.renderMax),
      gpuAvg: r1(n.finMs / (n.finN || 1)),
      tex: n.texN + ' in ' + Math.round(n.texMs) + 'ms',
      moveAvg: r1(n.moveMs / (n.moves || 1)),
      touches: n.touches,
      canvas: c ? c.width + 'x' + c.height : 'none',
    });
    Object.keys(n).forEach((k) => { n[k] = 0; });
  }, 2000);
}

function Run({ run }) {
  const { t, lang } = useTranslation('common');
  const mode = run.party?.gameData?.mode ?? run.mode;
  // The bests the host sent, kept current as this page's runs beat them.
  const bestsRef = useRef(run.bests || {});
  const host = useMemo(() => ({
    t,
    lang,
    volume: typeof run.volume === 'number' ? run.volume : 1,
    countryName: (code) => nameFromCode(code, lang),
    flagUrl: flagSrc,
    countriesUrl: countriesUrlFor(mode, COUNTRIES_URL),
    shapesUrl: SHAPES_URL,
    boardUrl,
    workerUrl: WORKER_URL,
    pinRenderer: pinPng,
    // A race names its board: World with the island nations has its own best.
    readBest: (mode, board) => bestsRef.current[bestId(mode, board)] || 0,
    saveBest: (mode, total, board) => {
      const id = bestId(mode, board);
      if (!isBetter(mode, total, bestsRef.current[id] || 0)) return;
      bestsRef.current = { ...bestsRef.current, [id]: total };
      postOut({ type: OUTBOUND.QUIZ_BEST, mode, total, board });
    },
    // A race has no round points to store (its record is the local best time).
    postRun: ({ spec, region, history }) => {
      if (!spec?.race && history.length) postOut({ type: OUTBOUND.QUIZ_RUN, body: runBody({ spec, region, history }) });
    },
    ...translatedHost({ lang, data: factsFor(lang), load: () => Promise.resolve(factsFor(lang)), cityIntel }),
  }), [t, lang, mode, run.volume]);

  if (run.party) {
    const { gameData, seat, timeOffset, blocked } = run.party;
    if (!gameData) return null;
    const { gameId, runId } = gameData;
    return (
      <PartyQuizRenderer
        {...{ gameData, host, timeOffset, blocked }}
        myId={seat}
        onExit={gameData.host ? () => postOut({ type: OUTBOUND.QUIZ_EXIT, gameId, runId }) : undefined}
        onReview={() => postOut({ type: OUTBOUND.QUIZ_PARTY_INTENT, gameId, runId, pick: { type: 'reviewRounds', runId } })}
        onLayerChange={(open) => postOut({ type: OUTBOUND.QUIZ_PARTY_LAYER, gameId, runId, open })}
        send={(pick) => postOut({ type: OUTBOUND.QUIZ_PARTY_INTENT, gameId, runId, pick })}
      />
    );
  }

  const Screen = isFindMode(run.mode) ? QuizFind : QuizGame;
  // Web's solo round stage (useQuizScreens), so web's rules for it apply here
  // too: its one entrance fade in place of the kit's, and the card's place on
  // tablets. A board (Languages) shows at once, as on web.
  const board = quizOf(run.mode)?.input === 'choice';
  return (
    <div className={`wg-quiz-stage${board ? ' wg-quiz-stage--instant' : ''}`}>
      <Screen
        {...host}
        mode={run.mode}
        region={run.region || defaultRegion(run.mode)}
        islands={!!run.islands}
        onRunEnd={() => postOut({ type: OUTBOUND.QUIZ_RUN_END })}
        onExit={() => postOut({ type: OUTBOUND.QUIZ_EXIT })}
        onPlayAgain={(restart) => {
          // The host may show an ad first; the run restarts when it says so.
          window.__quizRestart = restart;
          postOut({ type: OUTBOUND.QUIZ_PLAY_AGAIN });
        }}
      />
    </div>
  );
}

function App() {
  const [run, setRun] = useState(null);

  const applyInbound = useCallback((msg) => {
    if (!msg) return;
    if (msg.type === INBOUND.QUIZ_CLOSE_PARTY_LAYER) {
      const layer = document.querySelector('.wg-quiz-race-standings__dialog[open]');
      if (layer && layer.dataset.gameId === msg.gameId && layer.dataset.runId === msg.runId) layer.close();
      return;
    }
    if (msg.type === INBOUND.QUIZ_RESUME) {
      const restart = window.__quizRestart;
      window.__quizRestart = null;
      if (restart) restart();
      return;
    }
    if (msg.type !== INBOUND.INIT && msg.type !== INBOUND.UPDATE_PROPS) return;
    const { insets, ...props } = msg.props || {};
    if (insets) {
      // The host's safe-area insets (the CSS above reads --wg-inset-*). The
      // tablet facts card is to clamp to --mf-float-*: under the native X
      // (inset + 52) and clear of the home indicator. A host that sends none
      // leaves env() alone in charge, as before.
      const root = document.documentElement.style;
      const px = (v) => (Number.isFinite(v) ? v : 0);
      ['top', 'right', 'bottom', 'left'].forEach((side) => root.setProperty(`--wg-inset-${side}`, px(insets[side]) + 'px'));
      root.setProperty('--mf-float-top', px(insets.top) + 60 + 'px');
      root.setProperty('--mf-float-bottom', px(insets.bottom) + 12 + 'px');
    }
    if (props.debug && !window.__quizProbe) {
      window.__quizProbe = true;
      startProbe();
    }
    if (props.lang && LANGS.includes(props.lang)) {
      // The globe's reveal names read the page's language (kit quizStyle).
      document.documentElement.lang = props.lang;
      try {
        window.localStorage.setItem('lang', props.lang);
        window.dispatchEvent(new CustomEvent('langChange', { detail: props.lang }));
      } catch (e) {}
    }
    setRun((prev) => {
      if (msg.type === INBOUND.INIT) return props;
      const { party, ...settings } = props;
      const current = prev?.party?.gameData;
      const incoming = party?.gameData;
      if (current && incoming?.gameId === current.gameId && (
        incoming.configRevision < current.configRevision ||
        incoming.runId === current.runId && incoming.race?.seq < current.race?.seq
      )) return { ...prev, ...settings };
      return { ...prev, ...props };
    });
  }, []);

  useEffect(() => {
    window[APPLY_FN] = (m) => {
      try {
        applyInbound(typeof m === 'string' ? JSON.parse(m) : m);
      } catch (e) {}
    };
    postOut({ type: OUTBOUND.READY });
    return () => {
      try {
        delete window[APPLY_FN];
      } catch (e) {}
    };
  }, [applyInbound]);

  return run && quizOf(run.party?.gameData?.mode ?? run.mode) ? <Run run={run} /> : null;
}

createRoot(document.getElementById('root')).render(<App />);
