// The round screens come from @mapfinder/quiz-kit; this file is WG's side of
// the contract: text, sounds, asset URLs, the pin, saving, and the party's
// socket and chrome. Client only (useQuizScreens loads it with ssr:false), so
// MapLibre stays out of the home bundle and never runs during prerender.

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { QuizFind, QuizGame } from '@mapfinder/quiz-kit';
// MapLibre's stylesheet loads with this chunk, never on the pages that have
// no globe. The kit's own sheets are in pages/_app.js (the placeholder needs
// them before this chunk arrives) and out-specify MapLibre's, so order is free.
import 'maplibre-gl/dist/maplibre-gl.css';
import { useTranslation } from '@/components/useTranslations';
import { asset } from '@/lib/basePath';
import sendEvent from '../utils/sendEvent';
import { partyQuizAnalytics, soloQuizAnalytics } from '../../shared/modes/quizAnalytics';
import { countriesUrlFor, flagSrc, isFindMode } from '@/shared/modes/client';
import nameFromCode from '../utils/nameFromCode';
import { getSfxVolume } from '../utils/audio';
import { HIDE_ACCOUNT_UI } from '../utils/accountUi';
import { readBest, saveBest, postRun } from './runStore';
import { cityIntel } from './cityIntel';
import { translatedHost } from './translatedHost';
import QuizResults from './QuizResults';
import PartyQuizRenderer from './PartyQuizRenderer';

const RoundOverScreen = dynamic(() => import('../roundOverScreen'), { ssr: false });

// MapLibre 6 finds its worker next to its own import.meta.url, which webpack
// rewrites; point it at the file in the one maplibre-gl copy (the kit's peer
// resolves to WG's own node_modules/maplibre-gl).
const WORKER_URL = new URL('../../node_modules/maplibre-gl/dist/maplibre-gl-worker.mjs', import.meta.url).href;
// Sounds in play are the kit's own MapFinder tones; WG only passes its volume
// setting (0 = muted). The hub and menus keep WG's click sound.

// public/modes/facts/<lang>.json (facts and capital names), once per page.
const factsFiles = new Map();
function loadFacts(lang) {
  if (!factsFiles.has(lang)) {
    factsFiles.set(lang, fetch(asset(`/modes/facts/${lang}.json`))
      .then((r) => {
        if (!r.ok) throw new Error(`facts ${r.status}`);
        return r.json();
      })
      .catch((e) => {
        factsFiles.delete(lang);
        throw e;
      }));
  }
  return factsFiles.get(lang);
}

// What every round screen gets from WG.
function useHost(session, mode) {
  const { t: text, lang } = useTranslation('common');
  const volume = getSfxVolume();
  // Facts and capital names in the player's language: the file arrives after
  // the first frame, and the names change once it is there.
  const [facts, setFacts] = useState(null);
  useEffect(() => {
    setFacts(null);
    if (lang.startsWith('en')) return undefined;
    let live = true;
    loadFacts(lang).then((d) => { if (live) setFacts(d); }).catch(() => {});
    return () => { live = false; };
  }, [lang]);
  const translated = useMemo(() => translatedHost({ lang, data: facts, load: () => loadFacts(lang), cityIntel }), [lang, facts]);
  return useMemo(() => ({
    t: text,
    lang,
    volume,
    countryName: (code) => nameFromCode(code, lang),
    flagUrl: flagSrc,
    countriesUrl: countriesUrlFor(mode, asset('/modes/countries.json')),
    shapesUrl: asset('/modes/shapes.json'),
    // A board mode's file for its region (States: one country's states).
    boardUrl: (region) => asset(`/modes/states/${region.toLowerCase()}.json`),
    workerUrl: WORKER_URL,
    pinRenderer: asset('/src-v2.png'),
    hideAccountUi: HIDE_ACCOUNT_UI,
    readBest,
    saveBest,
    postRun: (run) => postRun({ session, ...run }),
    ...translated,
  }), [text, lang, session, mode, volume, translated]);
}

// Dev only: `?quizShort=3` makes solo runs 3 rounds (races: 3 places) until
// `?quizShort=0`, so the end screens are quick to reach. Short runs save no
// best and post no run.
export const DEV_SHORT_KEY = 'wg_dev_quiz_short';
function devShortRounds() {
  if (process.env.NODE_ENV === 'production') return 0;
  try {
    const asked = new URLSearchParams(window.location.search).get('quizShort');
    if (asked !== null) window.localStorage.setItem(DEV_SHORT_KEY, asked);
    return Math.max(0, parseInt(window.localStorage.getItem(DEV_SHORT_KEY), 10) || 0);
  } catch {
    return 0;
  }
}
const noop = () => {};

// A singleplayer run. `onPlayAgainSp(then)` is the ad between games: the
// restart waits for it, so a race clock never runs under the ad (portals
// require play to pause). `standby`: a landing page's intro is
// over the screen, so the planet only turns and the run waits for its Play.
// `insets`: the screen the intro's words cover (the planet frames itself in
// the rest), then the whole screen once Play is pressed.
export function SoloRound({ mode, region, islands, session, standby = false, insets, onExit, onPlayAgainSp, onPlaying }) {
  const host = useHost(session, mode);
  const [short] = useState(devShortRounds);
  const [analytics] = useState(() => soloQuizAnalytics(sendEvent, { mode, region, islands }));
  useEffect(() => {
    if (!standby) analytics.start();
  }, [standby, analytics]);
  // `onPlaying(active)`: the run is in play (portal gameplay events). False
  // in standby, on the end screen and through the ad before a replay.
  const [ended, setEnded] = useState(false);
  useEffect(() => {
    onPlaying?.(!standby && !ended);
  }, [standby, ended]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => onPlaying?.(false), []); // eslint-disable-line react-hooks/exhaustive-deps
  const Run = isFindMode(mode) ? QuizFind : QuizGame;
  // Play Again during the ad: one ad per press, and no restart once the
  // player has left the run (Back under the ad).
  const adPendingRef = useRef(false);
  const mountedRef = useRef(false);
  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);
  const playAgain = (restart) => {
    const resume = () => {
      restart();
      setEnded(false);
      analytics.replay();
    };
    if (!onPlayAgainSp) return resume();
    if (adPendingRef.current) return;
    adPendingRef.current = true;
    onPlayAgainSp(() => {
      adPendingRef.current = false;
      if (mountedRef.current) resume();
    });
  };
  return (
    <Run
      {...host}
      {...(short ? { devRounds: short, saveBest: noop, postRun: noop } : null)}
      mode={mode}
      region={region}
      islands={islands}
      standby={standby}
      insets={insets}
      renderResults={result => <QuizResults host={host} mode={mode} region={region} islands={islands} result={result} />}
      onExit={onExit}
      onRunEnd={() => {
        setEnded(true);
        analytics.finish();
      }}
      onPlayAgain={playAgain}
    />
  );
}

const trackParty = partyQuizAnalytics(sendEvent);

// The quiz owns standings and host controls. The web app owns the socket
// and its full round-by-round review map.
export function PartyRound({ multiplayerState, ws, timeOffset = 0, session, options, backBtnPressed, reviewBackRef, blocked, leaving }) {
  const gd = multiplayerState?.inGame ? multiplayerState.gameData : null;
  const host = useHost(session, gd?.mode);
  useEffect(() => { trackParty(gd); }, [gd]);
  const [reviewRun, setReviewRun] = useState(null);
  const reviewing = gd?.state === 'end' && !!gd.runId && reviewRun === gd.runId;
  // Both Back buttons close the breakdown. Only Back on standings can leave the party.
  useLayoutEffect(() => {
    if (!reviewing) return;
    reviewBackRef.current = () => setReviewRun(null);
    return () => { reviewBackRef.current = null; };
  }, [reviewing, reviewBackRef]);
  const needsSync = gd?.race?.needsSync;
  useEffect(() => {
    if (!needsSync || blocked || ws?.readyState !== 1) return;
    const resync = () => {
      if (ws.readyState === 1) ws.send(JSON.stringify({ type: 'raceResync', runId: gd.runId }));
    };
    resync();
    const retry = setInterval(resync, 2000);
    return () => clearInterval(retry);
  }, [needsSync, blocked, ws, gd?.runId]);
  if (!gd) return null;
  const send = (msg) => {
    if (ws?.readyState !== 1) return false;
    try {
      ws.send(JSON.stringify(msg));
      return true;
    } catch {
      return false;
    }
  };
  // The breakdown opens over the standings, which stay mounted: rebuilding
  // the quiz on Back replayed its globe, last reveal and end card.
  return (
    <>
      <PartyQuizRenderer
        {...{ host, send, timeOffset }}
        onExit={gd.host ? () => backBtnPressed() : undefined}
        onReview={() => setReviewRun(gd.runId)}
        gameData={gd}
        myId={gd.myId}
        blocked={blocked || needsSync || ws?.readyState !== 1}
        leaving={leaving}
      />
      {reviewing && !leaving && (
        // RoundOverScreen reads the room's raw roundHistory from multiplayerState
        // and converts its nested locations and guesses into map coordinates.
        <RoundOverScreen
          duel={false} multiplayerState={multiplayerState} gameId={gd.code} session={session} options={options}
          points={gd.players?.find(p => p.id === gd.myId)?.score || 0} maxPoints={gd.rounds * 5000}
          button2Text={host.t('back')} button2Press={() => setReviewRun(null)}
        />
      )}
    </>
  );
}
