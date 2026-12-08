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
// Web's order (pages/_app.js): MapLibre, the kit's screens, its theme, WG's.
import maplibreCss from 'maplibre-gl/dist/maplibre-gl.css';
import kitCss from '@mapfinder/quiz-kit/quiz-kit.css';
import themeCss from '@mapfinder/quiz-kit/themes/mapfinder.css';
import quizCss from '@/styles/quiz.css';
// Everything the globe fetches ships in the page, so a run needs the network
// for map tiles and flags only.
import workerSrc from 'text:node_modules/maplibre-gl/dist/maplibre-gl-worker.mjs';
import countriesJson from 'text:public/modes/countries.json';
import shapesJson from 'text:public/modes/shapes.json';
import pinPng from '../public/src-v2.png';
import geistLatin from '../public/fonts/geist-latin.woff2';
import geistLatinExt from '../public/fonts/geist-latin-ext.woff2';
import { useTranslation } from '@/components/useTranslations';
import nameFromCode from '@/components/utils/nameFromCode';
import { cityIntel } from '@/components/quiz/cityIntel';
import { flagSrc, isFindMode, quizOf } from '@/shared/modes/client';
import { isBetter, runBody } from '@/shared/modes/run';
import { INBOUND, OUTBOUND, APPLY_FN } from '@/shared/embed/protocol';

// The page's audio session mixes with the app's music instead of interrupting
// it (WebKit; see embed/shims/audio.js). Set before the kit's tones make a context.
try { if (navigator.audioSession) navigator.audioSession.type = 'ambient'; } catch (e) {}

const blobUrl = (text, type) => URL.createObjectURL(new Blob([text], { type }));
const WORKER_URL = blobUrl(workerSrc, 'text/javascript');
const COUNTRIES_URL = blobUrl(countriesJson, 'application/json');
const SHAPES_URL = blobUrl(shapesJson, 'application/json');

const style = document.createElement('style');
style.textContent =
  maplibreCss + kitCss + themeCss +
  // The kit's font ships in the page; the stylesheet's paths are web's.
  quizCss
    .replace('../public/fonts/geist-latin.woff2', geistLatin)
    .replace('../public/fonts/geist-latin-ext.woff2', geistLatinExt) +
  'html,body,#root{height:100%;margin:0;padding:0;background:#000;overflow:hidden;}' +
  // The page is full screen in the app, so the top safe-area inset is real
  // here (on web it is 0). The kit adds it to the Find card's top but not to
  // the chip above it, which leaves a gap as tall as the notch between them.
  '@media (max-width:999px) and (min-height:501px){.mf-quiz--find .mf-card.mf-find{top:calc(var(--mf-band,56px) + 68px);}}';
document.head.appendChild(style);

const LANGS = ['en', 'es', 'fr', 'de', 'ru'];

function postOut(msg) {
  try {
    if (window.ReactNativeWebView) window.ReactNativeWebView.postMessage(JSON.stringify(msg));
  } catch (e) {}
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
  // The bests the host sent, kept current as this page's runs beat them.
  const bestsRef = useRef(run.bests || {});
  const host = useMemo(() => ({
    t,
    lang,
    volume: typeof run.volume === 'number' ? run.volume : 1,
    countryName: (code) => nameFromCode(code, lang),
    flagUrl: flagSrc,
    countriesUrl: COUNTRIES_URL,
    shapesUrl: SHAPES_URL,
    workerUrl: WORKER_URL,
    pinRenderer: pinPng,
    readBest: (mode) => bestsRef.current[mode] || 0,
    saveBest: (mode, total) => {
      if (!isBetter(mode, total, bestsRef.current[mode] || 0)) return;
      bestsRef.current = { ...bestsRef.current, [mode]: total };
      postOut({ type: OUTBOUND.QUIZ_BEST, mode, total });
    },
    // A race has no round points to store (its record is the local best time).
    postRun: ({ spec, region, history }) => {
      if (!spec?.race && history.length) postOut({ type: OUTBOUND.QUIZ_RUN, body: runBody({ spec, region, history }) });
    },
    cityIntel,
  }), [t, lang, run.volume]);

  const Screen = isFindMode(run.mode) ? QuizFind : QuizGame;
  return (
    <Screen
      {...host}
      mode={run.mode}
      region={run.region || 'all'}
      islands={!!run.islands}
      onRunEnd={() => postOut({ type: OUTBOUND.QUIZ_RUN_END })}
      onExit={() => postOut({ type: OUTBOUND.QUIZ_EXIT })}
      onPlayAgain={(restart) => {
        // The host may show an ad first; the run restarts when it says so.
        window.__quizRestart = restart;
        postOut({ type: OUTBOUND.QUIZ_PLAY_AGAIN });
      }}
    />
  );
}

function App() {
  const [run, setRun] = useState(null);

  const applyInbound = useCallback((msg) => {
    if (!msg) return;
    if (msg.type === INBOUND.QUIZ_RESUME) {
      const restart = window.__quizRestart;
      window.__quizRestart = null;
      if (restart) restart();
      return;
    }
    if (msg.type !== INBOUND.INIT && msg.type !== INBOUND.UPDATE_PROPS) return;
    const props = msg.props || {};
    if (props.debug && !window.__quizProbe) {
      window.__quizProbe = true;
      startProbe();
    }
    if (props.lang && LANGS.includes(props.lang)) {
      try {
        window.localStorage.setItem('lang', props.lang);
        window.dispatchEvent(new CustomEvent('langChange', { detail: props.lang }));
      } catch (e) {}
    }
    setRun((prev) => ({ ...prev, ...props }));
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

  return run && quizOf(run.mode) ? <Run run={run} /> : null;
}

createRoot(document.getElementById('root')).render(<App />);
