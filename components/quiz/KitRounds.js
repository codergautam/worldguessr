// The round screens come from @mapfinder/quiz-kit; this file is WG's side of
// the contract: text, sounds, asset URLs, the pin, saving, and the party's
// socket and chrome. Client only (useQuizScreens loads it with ssr:false), so
// MapLibre stays out of the home bundle and never runs during prerender.

import { useEffect, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { QuizFind, QuizGame } from '@mapfinder/quiz-kit';
// MapLibre's stylesheet loads with this chunk, never on the pages that have
// no globe. The kit's own sheets are in pages/_app.js (the placeholder needs
// them before this chunk arrives) and out-specify MapLibre's, so order is free.
import 'maplibre-gl/dist/maplibre-gl.css';
import { useTranslation } from '@/components/useTranslations';
import { asset } from '@/lib/basePath';
import { countriesUrlFor, flagSrc, isFindMode } from '@/shared/modes/client';
import nameFromCode from '../utils/nameFromCode';
import { getSfxVolume } from '../utils/audio';
import { HIDE_ACCOUNT_UI } from '../utils/accountUi';
import PlayerList from '../playerList';
import TeamScorebar from '../teamScorebar';
import BannerText from '../bannerText';
import deriveTeamEndFallback from '../utils/teamDuelEndFallback';
import { readBest, saveBest, postRun } from './runStore';
import { cityIntel } from './cityIntel';
import { translatedHost } from './translatedHost';

const RoundOverScreen = dynamic(() => import('../roundOverScreen'), { ssr: false });
const EMPTY = [];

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
    // A race has no round points to store (its record is the local best time).
    postRun: ({ spec, region, history }) => { if (!spec?.race) postRun({ session, spec, region, history }); },
    ...translated,
  }), [text, lang, session, mode, volume, translated]);
}

// A singleplayer run. `onPlayAgainSp(then)` is the ad between games: the
// restart waits for it, so a race clock never runs under the ad (portals
// require play to pause). `standby`: a landing page's intro is
// over the screen, so the planet only turns and the run waits for its Play.
export function SoloRound({ mode, region, islands, session, leaving, standby = false, onExit, onPlayAgainSp }) {
  const host = useHost(session, mode);
  const Run = isFindMode(mode) ? QuizFind : QuizGame;
  // Play Again during the ad: one ad per press, and no restart once the
  // player has left the run (Back under the ad, the exit fade).
  const adPendingRef = useRef(false);
  const leavingRef = useRef(false);
  leavingRef.current = !!leaving;
  const mountedRef = useRef(false);
  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);
  const playAgain = (restart) => {
    if (!onPlayAgainSp) return restart();
    if (adPendingRef.current) return;
    adPendingRef.current = true;
    onPlayAgainSp(() => {
      adPendingRef.current = false;
      if (mountedRef.current && !leavingRef.current) restart();
    });
  };
  return (
    <Run
      {...host}
      mode={mode}
      region={region}
      islands={islands}
      leaving={leaving}
      standby={standby}
      onExit={onExit}
      onPlayAgain={playAgain}
    />
  );
}

// A party game whose mode is a quiz: the kit plays the rounds, WG keeps its
// player list, team bar, banner and end screen.
export function PartyRound({ multiplayerState, ws, timeOffset, session, options, backBtnPressed }) {
  const host = useHost(session);
  const { t: text } = useTranslation('common');
  const gd = multiplayerState?.inGame ? multiplayerState.gameData : null;
  if (!gd) return null;
  const me = gd.players?.find((p) => p.id === gd.myId);
  const mp = {
    state: gd,
    myId: gd.myId,
    send: (msg) => ws?.send(JSON.stringify(msg)),
    timeOffset,
    renderPlayers: () => <PlayerList multiplayerState={multiplayerState} fadingOut={false} />,
    renderTeamBar: () => <TeamScorebar gameData={gd} />,
    renderBanner: (banner) => <BannerText text={banner} shown={true} />,
    renderEnd: () => {
      const back = gd.host ? { button2Text: text('back'), button2Press: () => backBtnPressed() } : { button2Text: null, button2Press: null };
      if (!gd.duel && !gd.teamGame) {
        return (
          <RoundOverScreen
            history={gd.history || EMPTY} duel={false} multiplayerState={multiplayerState} gameId={gd.code}
            points={me?.score || 0} maxPoints={gd.rounds * 5000} {...back} session={session} options={options}
          />
        );
      }
      if (gd.public) return null;
      return (
        <RoundOverScreen
          history={gd.history || EMPTY} duel={true} data={gd.duelEnd ?? deriveTeamEndFallback(gd)}
          multiplayerState={multiplayerState} gameId={gd.code} {...back} session={session} options={options}
        />
      );
    },
  };
  return <QuizGame {...host} mp={mp} onExit={() => backBtnPressed()} />;
}
