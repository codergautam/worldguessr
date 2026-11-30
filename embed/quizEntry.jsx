// The quiz round screens for the mobile app: the kit's QuizFind / QuizGame
// (the same ones web mounts in components/quiz/KitRounds.js) in one page the
// app loads in a WebView. The hub is native; this page is one run. The host
// sends { mode, region, islands, lang, volume, bests } and keeps what a run
// leaves behind: the best score, the storeGame save, the ad between runs.

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { QuizFind, QuizGame } from '@mapfinder/quiz-kit';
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
  'html,body,#root{height:100%;margin:0;padding:0;background:#000;overflow:hidden;}';
document.head.appendChild(style);

const LANGS = ['en', 'es', 'fr', 'de', 'ru'];

function postOut(msg) {
  try {
    if (window.ReactNativeWebView) window.ReactNativeWebView.postMessage(JSON.stringify(msg));
  } catch (e) {}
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
