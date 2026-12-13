// The quiz family as one unit for home.js: its screens ('quizzes' = the hub,
// 'quiz' = a singleplayer run), entry and exit with their animations, URLs
// and landings, Back, the navbar pill, page meta, and what to render, plus
// party games whose mode is a quiz.
//
// home.js knows none of this. It holds a list of mode-screen units and asks
// each the same questions (see the returned object), so another family of
// non-Street-View modes plugs in as one more unit, not as edits all over home.

import { useLayoutEffect, useEffect, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { useTranslation } from '@/components/useTranslations';
import { isQuizMode, QUIZ_PARTIES } from '../../shared/modes/catalog.js';
import { QUIZ_EXIT_MS } from '@mapfinder/quiz-kit/core';
import { quizOf, QUIZ_IDS, QUIZ_PATHS, quizModeFromPath, quizKey } from '../modes/quizClient';
import { defaultRegion, isRegionOf } from '../../shared/modes/client.js';
import { raceCardMotion } from './raceCardMotion';
import QuizzesPage, { onSheetEntry } from './QuizzesPage';
import { QuizIntro, LandingIntro } from './QuizAbout';
import { QUIZ_LANDINGS, landingOf, landingPath, landingFromPath, landingKey } from '../../shared/modes/landings.js';

// The round screens (kit + globe) load client-side; until then the screen is
// already the kit's starfield, so the first frame is space, not a blank. A
// board mode (Languages) has no space: its first frame is its own dimmed
// backdrop. next/dynamic gives a loader no props, so the round's render
// notes the mode here first. On a landing page (/countries ...) the screen
// is there from the server's HTML on, so it has no entrance: a fade would
// show the home page first and then turn it black.
let fallbackMode = null;
let fallbackInstant = false;
const INSTANT = { animation: 'none' };
function SpaceFallback({ mode = fallbackMode } = {}) {
  const style = fallbackInstant ? INSTANT : undefined;
  if (quizOf(mode)?.input === 'choice') {
    return <div className="mf-quiz mf-quiz--board" style={style}><div className="mf-space mf-space--board" /></div>;
  }
  return (
    <div className="mf-quiz" style={style}>
      <div className="mf-globe">
        <div className="mf-space">
          <div className="mf-stars mf-stars--far" />
          <div className="mf-stars mf-stars--mid" />
          <div className="mf-stars mf-stars--near" />
        </div>
      </div>
    </div>
  );
}
const SoloRound = dynamic(() => import('./KitRounds').then((m) => m.SoloRound), { ssr: false, loading: SpaceFallback });
const PartyRound = dynamic(() => import('./KitRounds').then((m) => m.PartyRound), { ssr: false, loading: SpaceFallback });

// The intro's fade-out (styles/quiz.css .quizLanding--leaving).
const INTRO_OUT_MS = 220;
const HUB = 'quizzes';
const RUN = 'quiz';
const isHubPath = (p) => /^\/quizzes\/?$/.test(p || '');
const isQuizPath = (p) => isHubPath(p) || !!quizModeFromPath(p) || !!landingFromPath(p);
// A region page plays its continent in full, island nations included; a mode
// with regions of its own (States) has no such choice.
const landingIslands = (page) => !quizOf(page.mode)?.regions;

// Inputs from home: the screen state, whether URLs may be rewritten, and the
// few app services a quiz needs (ads between games, starting a party, the
// party's own Back, session/options for saving and the end screen).
export function useQuizScreens({
  screen, setScreen, initialScreen, skipUrlSync, inGame,
  session, options, partyEnabled, startParty, midgameAd,
}) {
  const { t: text } = useTranslation('common');
  // { mode, region, islands } on the 'quiz' screen. A landing page
  // starts with its run (`landing`), so the server's HTML is already the round
  // screen and the home page never paints under it.
  // A region page (shared/modes/landings.js) is its mode with the region set.
  const landingPage = landingOf(initialScreen);
  const landingMode = QUIZ_IDS.includes(initialScreen) ? initialScreen : QUIZ_IDS.includes(landingPage?.mode) ? landingPage.mode : null;
  const [run, setRun] = useState(() => (landingMode ? { mode: landingMode, region: landingPage?.region || defaultRegion(landingMode), islands: !!landingPage && landingIslands(landingPage), landing: true } : null));
  // True until the landing effect below has set the screen.
  const bootRef = useRef(!!landingMode);
  // /quizzes the same way: the hub is in the server's HTML (its heading, the
  // modes and the text under them are what a search engine reads).
  const hubBootRef = useRef(initialScreen === HUB);
  // A visitor who lands straight on a mode's URL first reads what the quiz is
  // (QuizIntro) over the round's own planet, which only turns until Play
  // (the kit's `standby`): one planet, from the intro into the first round.
  const [introDone, setIntroDone] = useState(!landingMode);
  // Play starts the round at once; the intro's words fade out over it.
  const [introLeft, setIntroLeft] = useState(!landingMode);
  const playFromIntro = () => {
    setIntroDone(true);
    setTimeout(() => setIntroLeft(true), INTRO_OUT_MS);
  };
  const [leaving, setLeaving] = useState(false);
  // The mode whose Play was pressed, while the hub plays its launch (and any
  // ad after it): the stage's space shows under the hub from that moment.
  const [launchMode, setLaunchMode] = useState(null);
  const leavingRef = useRef(false);
  const exitTimerRef = useRef(null);
  const screenRef = useRef(screen);
  screenRef.current = screen;
  const runRef = useRef(run);
  runRef.current = run;
  // Counts changes of screen or run, so a callback that arrives late (after
  // an ad) can tell the player has gone somewhere else meanwhile.
  const visitRef = useRef(0);
  // The hub reopens on the mode last played.
  const lastModeRef = useRef(null);

  const owns = (s) => s === HUB || s === RUN;

  // The screen plays its exit (`leaving`) before the next one replaces it.
  const exitThen = (action) => {
    if (leavingRef.current) return;
    leavingRef.current = true;
    setLeaving(true);
    exitTimerRef.current = setTimeout(() => {
      exitTimerRef.current = null;
      leavingRef.current = false;
      setLeaving(false);
      action();
    }, QUIZ_EXIT_MS);
  };
  // Any other change of screen or run (browser Back, another quiz) cancels a
  // pending exit, so its timer cannot fire later and a new screen never
  // mounts with the exit playing.
  useLayoutEffect(() => () => {
    visitRef.current += 1;
    setLaunchMode(null);
    if (!exitTimerRef.current) return;
    clearTimeout(exitTimerRef.current);
    exitTimerRef.current = null;
    leavingRef.current = false;
    setLeaving(false);
  }, [screen, run]);

  // The Quizzes page's sheet has its own history entry (Back closes it); a
  // new screen takes that entry's place instead of stacking on it.
  const writeUrl = (path, state) => {
    // The query stays: CrazyGames is recognised by its ?crazygames (getPlatform).
    window.history[onSheetEntry() ? 'replaceState' : 'pushState'](state, '', path + window.location.search);
  };
  const pushUrl = (path, state) => {
    if (skipUrlSync || typeof window === 'undefined' || window.location.pathname === path) return;
    writeUrl(path, state);
  };
  // The hub's Back: closes its sheet when one is open.
  const hubBackRef = useRef(null);
  function openHub({ fromLanding = false } = {}) {
    if (!fromLanding) pushUrl('/quizzes', { wgQuizzes: true });
    setRun(null);
    setScreen(HUB);
  }
  function openRun(mode, { region, islands = false, fromLanding = false } = {}) {
    if (!quizOf(mode)) return;
    if (!fromLanding) pushUrl(QUIZ_PATHS[mode], { wgQuiz: mode });
    lastModeRef.current = mode;
    setRun({ mode, region: region ?? defaultRegion(mode), islands });
    setScreen(RUN);
  }

  // Landings (pages/quizzes.js, pages/quizzes/countries.js ...): before the first paint,
  // so the menu never shows.
  useLayoutEffect(() => {
    if (initialScreen === HUB) {
      hubBootRef.current = false;
      openHub({ fromLanding: true });
    } else if (bootRef.current) {
      // the run is already rendered; only the screen is still 'home'
      bootRef.current = false;
      lastModeRef.current = landingMode;
      setScreen(RUN);
    } else if (landingMode) openRun(landingMode, { fromLanding: true });
  }, [initialScreen]); // eslint-disable-line react-hooks/exhaustive-deps

  // Leaving the quiz screens drops their URL (entering pushes its own).
  const prevScreenRef = useRef(screen);
  useEffect(() => {
    const prev = prevScreenRef.current;
    prevScreenRef.current = screen;
    if (owns(prev) && !owns(screen) && !skipUrlSync && typeof window !== 'undefined' && isQuizPath(window.location.pathname)) {
      writeUrl('/', {});
    }
  }, [screen]); // eslint-disable-line react-hooks/exhaustive-deps

  // Warm the round screens (globe, kit CSS) while the hub is open, so Play
  // opens straight onto the globe instead of a loading frame.
  useEffect(() => {
    if (owns(screen)) import('./KitRounds').catch(() => {});
  }, [screen]); // eslint-disable-line react-hooks/exhaustive-deps

  return {
    // Is this screen one of ours? (The wordmark's new-location shortcut and
    // other Street View chrome stay out of it.)
    owns,
    // Did the player arrive on one of our landing pages? (No tutorial.)
    isLanding: (initial) => initial === HUB || QUIZ_IDS.includes(initial) || !!landingOf(initial),
    openHub: () => openHub(),
    // The navbar Back. True when handled.
    handleBack() {
      if (screen === RUN && !inGame) { exitThen(() => openHub()); return true; }
      if (screen === HUB) {
        if (!hubBackRef.current?.()) exitThen(() => setScreen('home'));
        return true;
      }
      return false;
    },
    // Browser Back/Forward landed on `path`. True when handled.
    handlePopState(path) {
      // A multiplayer game stays on screen: put the URL back instead of
      // opening the hub or a run over it.
      if (inGame && isQuizPath(path)) {
        window.history.replaceState({}, '', '/');
        return true;
      }
      if (isHubPath(path)) { openHub({ fromLanding: true }); return true; }
      const page = landingFromPath(path);
      if (page) { openRun(page.mode, { region: page.region, islands: landingIslands(page), fromLanding: true }); return true; }
      const mode = quizModeFromPath(path);
      if (mode) {
        // the run's region only where it is one of this mode's (a continent is not a States region)
        const r = runRef.current?.region;
        openRun(mode, { region: isRegionOf(mode, r) ? r : undefined, islands: runRef.current?.islands, fromLanding: true });
        return true;
      }
      if (owns(screenRef.current)) { setRun(null); setScreen('home'); return true; }
      return false;
    },
    // Title / description / canonical for our landing pages, or null.
    meta(initial) {
      if (initial === HUB) return { title: text('quizzesTabTitle'), desc: text('quizzesDescMeta'), canonical: 'https://www.worldguessr.com/quizzes' };
      const page = landingOf(initial);
      if (page) return { title: text(landingKey(page, 'TabTitle')), desc: text(landingKey(page, 'DescMeta')), canonical: `https://www.worldguessr.com${landingPath(page)}` };
      if (!QUIZ_IDS.includes(initial)) return null;
      return { title: text(quizKey(initial, 'TabTitle')), desc: text(quizKey(initial, 'DescMeta')), canonical: `https://www.worldguessr.com${QUIZ_PATHS[initial]}` };
    },
    // The About panel (components/aboutPanel.js) for our landing pages: the
    // page's heading, two plain paragraphs (<key>AboutP1 / P2) and links to
    // the other quiz pages, so a crawler reaches them all from any one. Null
    // on the hub, which has its own section (QuizAbout).
    about(initial) {
      const page = landingOf(initial);
      const base = page ? `quizLanding${page.key}` : QUIZ_IDS.includes(initial) ? quizKey(initial) : null;
      if (!base) return null;
      const here = page ? landingPath(page) : QUIZ_PATHS[initial];
      // (/quizzes itself is in the panel's own links.)
      const links = [
        ...QUIZ_IDS.map((id) => ({ href: QUIZ_PATHS[id], label: quizKey(id, 'Heading') })),
        ...QUIZ_LANDINGS.map((l) => ({ href: landingPath(l), label: landingKey(l, 'Heading') })),
      ].filter((l) => l.href !== here);
      return { h1: `${base}Heading`, paragraphs: [`${base}AboutP1`, `${base}AboutP2`], faq: [], links };
    },
    // Is this party game ours to render? (Its mode is a quiz.)
    ownsParty: (gameData) => isQuizMode(gameData?.mode),
    render() {
      // One stage holds the round from Play on: the space under the hub's
      // launch, then the loading placeholder, then the kit. It owns the one
      // entrance fade (styles/quiz.css .wg-quiz-stage), so swapping what is
      // inside it never fades the screen out and back in.
      const solo = run && (screen === RUN || bootRef.current) ? run : null;
      // A board mode (Languages) has no space to show early: the hub dims
      // itself on the way out and the board holds that dim (styles/quiz.css).
      const board = (m) => quizOf(m)?.input === 'choice';
      const stageMode = solo ? solo.mode : screen === HUB && !board(launchMode) ? launchMode : null;
      if (solo) {
        fallbackMode = solo.mode;
        fallbackInstant = !!solo.landing;
      }
      // The photo's dim (styles/quiz.css .quizzesDim) is one layer under both
      // screens for as long as a quiz screen is up. It belonged to the hub
      // once: a round that ended then faded out to the bright photo, and the
      // hub dimmed it again, which read as a flicker. It leaves only with
      // the hub's own exit to the home screen (not with a launch).
      const dimOut = screen === HUB && leaving && !launchMode;
      // The stage comes next so the hub (same z-index) stays on top of it.
      return (
        <>
          {(stageMode || screen === HUB || hubBootRef.current) && (
            <div className={`quizzesDim${dimOut ? ' quizzesDim--out' : ''}`} aria-hidden="true" />
          )}
          {stageMode && (
            <div ref={quizOf(stageMode)?.race ? raceCardMotion : undefined} className={`wg-quiz-stage${solo?.landing || board(stageMode) ? ' wg-quiz-stage--instant' : ''}`}>
              {solo ? (
                <SoloRound
                  standby={!!solo.landing && !introDone}
                  key={`${solo.mode}:${solo.region}:${solo.islands ? 1 : 0}`}
                  mode={solo.mode}
                  region={solo.region}
                  islands={solo.islands}
                  session={session}
                  leaving={leaving}
                  onExit={() => exitThen(() => openHub())}
                  onPlayAgainSp={(then) => midgameAd(then)}
                />
              ) : <SpaceFallback mode={stageMode} />}
              {solo?.landing && !introLeft && (landingPage
                ? <LandingIntro heading={text(landingKey(landingPage, 'Heading'))} intro={text(landingKey(landingPage, 'Intro'))} leaving={introDone} onPlay={playFromIntro} />
                : <QuizIntro mode={solo.mode} leaving={introDone} onPlay={playFromIntro} />)}
            </div>
          )}
          {(screen === HUB || hubBootRef.current) && (
            <QuizzesPage
              // Arrived on /quizzes itself: the page explains itself below the hub.
              landing={initialScreen === HUB && !skipUrlSync}
              partyEnabled={QUIZ_PARTIES && partyEnabled}
              leaving={leaving}
              historyOk={!skipUrlSync}
              backRef={hubBackRef}
              initialMode={lastModeRef.current}
              // The ad may end long after the exit (portal builds); if the
              // player went Back meanwhile, the run must not open over home.
              onPlay={(mode, region, islands) => {
                setLaunchMode(mode);
                exitThen(() => {
                  const visit = visitRef.current;
                  midgameAd(() => { if (visitRef.current === visit) openRun(mode, { region, islands }); });
                });
              }}
              onParty={(mode, region) => {
                lastModeRef.current = mode;
                setRun(null);
                startParty(mode, quizOf(mode)?.supportsRegion ? region : 'all');
              }}
            />
          )}
        </>
      );
    },
    renderParty({ multiplayerState, ws, timeOffset, backBtnPressed }) {
      fallbackMode = multiplayerState?.gameData?.mode;
      fallbackInstant = false;
      return (
        <PartyRound
          multiplayerState={multiplayerState} ws={ws} timeOffset={timeOffset}
          session={session} options={options} backBtnPressed={backBtnPressed}
        />
      );
    },
  };
}
