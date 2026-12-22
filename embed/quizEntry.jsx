// The quiz round screens for the mobile app: the kit's QuizFind / QuizGame
// (the same ones web mounts in components/quiz/KitRounds.js) in one page the
// app loads in a WebView. The hub is native; this page is one run. The host
// sends { mode, region, islands, lang, volume, bests } and keeps what a run
// leaves behind: the best score, the storeGame save, the ad between runs.

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { QuizFind, QuizGame } from '@mapfinder/quiz-kit';
// The kit's screens, its theme, then WG's sheet last. Web's order
// is not the same (pages/_app.js loads WG's sheet before the kit's), so an
// override in styles/quiz.css must outrank the kit's rule to work on web;
// here it would win by its place alone.
import kitCss from '@mapfinder/quiz-kit/quiz-kit.css';
import themeCss from '@mapfinder/quiz-kit/themes/mapfinder.css';
import quizCss from '@/styles/quiz.css';
import roundChipCss from '@/styles/roundChip.css';
import animatedCounterCss from '@/styles/animatedCounter.css';
// Everything the globe fetches ships in the page, so a run needs the network
// for map tiles and flags only.
import pinPng from '../public/src-v2.png';
import shareGlobe from '../public/world-tile.jpg';
import jockeyOne from '../public/fonts/jockey-one-latin.woff2';
import lexendLatin from '../public/fonts/lexend-latin.woff2';
import lexendLatinExt from '../public/fonts/lexend-latin-ext.woff2';
import rubikCyrillic from '../public/fonts/rubik-cyrillic.woff2';
import rubikCyrillicExt from '../public/fonts/rubik-cyrillic-ext.woff2';
import { useTranslation } from '@/components/useTranslations';
import nameFromCode from '@/components/utils/nameFromCode';
import { cityIntel } from '@/components/quiz/cityIntel';
import { translatedHost } from '@/components/quiz/translatedHost';
import { quizRoundChip } from '@/components/quiz/quizRoundChip';
import QuizResults from '@/components/quiz/QuizResults';
import QuizMapGuard from '@/components/quiz/QuizMapGuard';
import PartyQuizRenderer from '@/components/quiz/PartyQuizRenderer';
import useRoundInsets from '@/components/quiz/useRoundInsets';
// Facts and capital names in the player's language (web loads them from
// /modes/facts/<lang>.json); parsed only for the run's language.
import factsDe from 'text:public/modes/facts/de.json';
import factsEs from 'text:public/modes/facts/es.json';
import factsFr from 'text:public/modes/facts/fr.json';
import factsRu from 'text:public/modes/facts/ru.json';
import { countriesUrlFor, defaultRegion, flagSrc, isFindMode, quizOf } from '@/shared/modes/client';
import { bestId, isBetter, runBody } from '@/shared/modes/run';
import { devQuizShortProps } from '@/shared/dev/quizDevShort';
import { INBOUND, OUTBOUND, APPLY_FN } from '@/shared/embed/protocol';

// The page's audio session mixes with the app's music instead of interrupting
// it (WebKit; see embed/shims/audio.js). Set before the kit's tones make a context.
try { if (navigator.audioSession) navigator.audioSession.type = 'ambient'; } catch (e) {}

const blobUrl = (text, type) => URL.createObjectURL(new Blob([text], { type }));
const FACTS = { de: factsDe, es: factsEs, fr: factsFr, ru: factsRu };
const factsParsed = {};
const factsFor = (lang) => {
  const k = String(lang || '').slice(0, 2);
  if (!(k in factsParsed)) {
    try { factsParsed[k] = FACTS[k] ? JSON.parse(FACTS[k]) : null; } catch (e) { factsParsed[k] = null; }
  }
  return factsParsed[k];
};
// Only make a blob for a map the current run actually uses.
const mapUrls = new Map();
function mapUrl(id) {
  if (!id) return undefined;
  if (!mapUrls.has(id)) {
    const data = document.getElementById('map-' + id);
    if (!data) return undefined;
    mapUrls.set(id, blobUrl(data.textContent, 'application/json'));
    data.remove();
  }
  return mapUrls.get(id);
}

// A safe-area edge: the WebView's env() inset or the host's (--wg-inset-*,
// set in applyInbound), whichever is larger. Some Android WebViews report
// env() as 0 under edge-to-edge; with no host value this is env() alone.
const inset = (side, min) => `max(${min}px, env(safe-area-inset-${side}, 0px), var(--wg-inset-${side}, 0px))`;

// The WebView has no globals.scss. Match its Lexend faces, including Rubik for Cyrillic.
const face = (src, range) =>
  `@font-face{font-family:Lexend;font-weight:100 900;src:url(${src}) format("woff2");unicode-range:${range}}`;
const style = document.createElement('style');
style.textContent =
  `@font-face{font-family:"Jockey One";src:url(${jockeyOne}) format("woff2")}` +
  face(rubikCyrillic, 'U+0301,U+0400-045F,U+0490-0491,U+04B0-04B1,U+2116') +
  face(rubikCyrillicExt, 'U+0460-052F,U+1C80-1C8A,U+20B4,U+2DE0-2DFF,U+A640-A69F,U+FE2E-FE2F') +
  face(lexendLatinExt, 'U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF') +
  face(lexendLatin, 'U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD') +
  kitCss + themeCss + roundChipCss + animatedCounterCss + quizCss +
  'html,body,#root{height:100%;margin:0;padding:0;background:transparent;overflow:hidden;}' +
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
  '.mf-facts--sheet{bottom:' + inset('bottom', 12) + ';}' +
  // Older Android WebViews also drop min/max/clamp. Keep the question below
  // the timer and give Shapes' absolutely positioned outline a visible slot.
  '@supports not (width:min(1px,2px)){' +
    '.wg-quiz-stage .mf-quiz .mf-quiz__chip{top:calc(var(--wg-inset-top,0px) + 8px);right:16px;}' +
    '.wg-quiz-stage .mf-quiz--find .mf-card.mf-find,.wg-quiz-stage .mf-quiz--capitals .mf-card.mf-mission{top:var(--mf-float-top,60px);width:94vw;max-width:34rem;}' +
    '.mf-quiz--find .mf-find .mf-find__stim{height:13vh;min-height:64px;max-height:120px;}' +
    '.mf-quiz .round-chip{background:var(--wg-quiz-round-chip-bg);}' +
    '.mf-quiz-chip__count{margin-right:10px;}' +
    '.mf-facts--sheet{bottom:var(--mf-float-bottom,12px);}' +
  '}';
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

// Only the Share tap allocates a canvas or sends an image over the bridge.
async function shareResult(message, draw, title) {
  const payload = { type: OUTBOUND.QUIZ_SHARE, message, title };
  try {
    const canvas = document.createElement('canvas');
    canvas.width = 1200;
    canvas.height = 630;
    const blob = await draw(canvas, shareGlobe);
    if (blob) {
      const image = await new Promise(resolve => {
        const reader = new FileReader();
        reader.onloadend = () => resolve(reader.result);
        reader.readAsDataURL(blob);
      });
      if (image && postOut({ ...payload, image })) return;
    }
  } catch {
    // A WebView that cannot export a PNG can still share the challenge.
  }
  postOut(payload);
}

function Run({ run, reviewBackRef }) {
  const { t, lang } = useTranslation('common');
  const mode = run.party?.gameData?.mode ?? run.mode;
  const { gameId, runId } = run.party?.gameData ?? {};
  const onLayerChange = useCallback(open => {
    postOut({ type: OUTBOUND.QUIZ_PARTY_LAYER, gameId, runId, open });
  }, [gameId, runId]);
  // The bests the host sent, kept current as this page's runs beat them.
  const bestsRef = useRef(run.bests || {});
  // The kit includes this score in result.best, so only the save can distinguish ties.
  const newScoreBest = useRef(false);
  const submission = useRef(null);
  const host = useMemo(() => ({
    t,
    lang,
    volume: typeof run.volume === 'number' ? run.volume : 1,
    countryName: (code) => nameFromCode(code, lang),
    flagUrl: flagSrc,
    countriesUrl: mapUrl(countriesUrlFor(mode, 'countries')),
    shapesUrl: quizOf(mode)?.pool === 'shapes' ? mapUrl('shapes') : undefined,
    boardUrl: mapUrl,
    pinRenderer: pinPng,
    // A race names its board: World with the island nations has its own best.
    readBest: (mode, board) => bestsRef.current[bestId(mode, board)] || 0,
    saveBest: (mode, total, board) => {
      const id = bestId(mode, board);
      const improved = isBetter(mode, total, bestsRef.current[id] || 0);
      newScoreBest.current = improved;
      if (!improved) return;
      bestsRef.current = { ...bestsRef.current, [id]: total };
      postOut({ type: OUTBOUND.QUIZ_BEST, mode, total, board });
    },
    postRun: (result) => {
      submission.current = Date.now();
      if (result.race || result.history.length) postOut({ type: OUTBOUND.QUIZ_RUN, id: submission.current, body: runBody(result) });
    },
    renderChip: quizRoundChip(t),
    ...translatedHost({ lang, data: factsFor(lang), load: () => Promise.resolve(factsFor(lang)), cityIntel }),
  }), [t, lang, mode, run.volume]);
  // Dev builds' short runs and instant ends (`devShort`) save no best and post no run.
  const dev = useMemo(() => devQuizShortProps(run.devShort), [run.devShort]);
  // The planet frames itself below the question card.
  const [stage, setStage] = useState(null);
  const insets = useRoundInsets(stage);

  if (run.party) {
    const { gameData, seat, timeOffset, blocked } = run.party;
    if (!gameData) return null;
    const screen = (
      <PartyQuizRenderer
        {...{ gameData, host, timeOffset, blocked }}
        myId={seat}
        onExit={gameData.host ? () => postOut({ type: OUTBOUND.QUIZ_EXIT, gameId, runId }) : undefined}
        reviewBackRef={reviewBackRef}
        onLayerChange={onLayerChange}
        send={(pick) => postOut({ type: OUTBOUND.QUIZ_PARTY_INTENT, gameId, runId, pick })}
      />
    );
    return <QuizMapGuard t={t}>{screen}</QuizMapGuard>;
  }

  const region = run.region || defaultRegion(run.mode);
  const Screen = isFindMode(run.mode) ? QuizFind : QuizGame;
  // Web's solo round stage (useQuizScreens), so web's rules for it apply here
  // too: its one entrance fade in place of the kit's, and the card's place on
  // tablets. A board (Languages) shows at once, as on web.
  const board = quizOf(run.mode)?.input === 'choice';
  const screen = (
    <div ref={setStage} className={`wg-quiz-stage wg-quiz-native${board ? ' wg-quiz-stage--instant' : ''}`}>
      <Screen
        {...host}
        insets={insets}
        insetsKeepZoom
        mode={run.mode}
        {...(dev ? { ...dev, saveBest: () => {}, postRun: () => {} } : null)}
        standby={!!run.standby}
        region={region}
        islands={!!run.islands}
        renderResults={result => <QuizResults host={host} mode={run.mode} region={region} islands={!!run.islands}
          {...(run.placement?.id === submission.current ? run.placement : null)}
          onRetry={() => postOut({ type: OUTBOUND.QUIZ_RETRY_PREVIEW })}
          onClaim={() => postOut({ type: OUTBOUND.QUIZ_CLAIM })}
          result={result.time || dev ? result : { ...result, newBest: newScoreBest.current }}
          onShare={shareResult} />}
        onRunEnd={() => postOut({ type: OUTBOUND.QUIZ_RUN_END })}
        onExit={() => postOut({ type: OUTBOUND.QUIZ_EXIT })}
        onPlayAgain={(restart) => {
          // The host may show an ad first; the run restarts when it says so.
          if (window.__quizRestart) return;
          window.__quizRestart = restart;
          postOut({ type: OUTBOUND.QUIZ_PLAY_AGAIN });
        }}
      />
    </div>
  );
  return <QuizMapGuard t={t} standby={run.standby}>{screen}</QuizMapGuard>;
}

function App() {
  const [run, setRun] = useState(null);
  const reviewBackRef = useRef(null);

  const applyInbound = useCallback((msg) => {
    if (!msg) return;
    if (msg.type === INBOUND.QUIZ_CLOSE_PARTY_LAYER) {
      const review = reviewBackRef.current;
      if (review && review.gameId === msg.gameId && review.runId === msg.runId) return review.close();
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

  return run && quizOf(run.party?.gameData?.mode ?? run.mode) ? <Run run={run} reviewBackRef={reviewBackRef} /> : null;
}

createRoot(document.getElementById('root')).render(<App />);
