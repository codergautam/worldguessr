// The quiz family as one unit for home.js: its screens ('quizzes' = the hub,
// 'quiz' = a singleplayer run), entry and exit with their animations, URLs
// and landings, Back, the navbar pill, page meta, and what to render, plus
// party games whose mode is a quiz.
//
// home.js knows none of this. It holds a list of mode-screen units and asks
// each the same questions (see the returned object), so another family of
// non-Street-View modes plugs in as one more unit, not as edits all over home.

import { useCallback, useLayoutEffect, useEffect, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { useTranslation } from '@/components/useTranslations';
import { localizedPath, withoutLocale } from '@/lib/basePath';
import { isQuizMode, QUIZ_PARTIES } from '../../shared/modes/catalog.js';
import { quizOf, QUIZ_IDS, QUIZ_PATHS, quizModeFromPath, quizKey, quizUrl, quizShareImage } from '../modes/quizClient';
import { quizCountry } from './quizCountry';
import { HUB_LAUNCH_MS, defaultRegion, playChoice } from '../../shared/modes/client.js';
import QuizzesPage, { onSheetEntry } from './QuizzesPage';
import { QuizIntro } from './QuizAbout';
import useRoundInsets from './useRoundInsets';
import { QUIZ_LANDINGS, landingOf, landingPath, landingFromPath, landingForBoard, landingKey } from '../../shared/modes/landings.js';

// Solo rounds (kit + globe) load client-side; until then the screen is
// already the kit's starfield, so the first frame is space, not a blank. A
// board mode (Languages) has no space: its first frame is its own dimmed
// backdrop. next/dynamic gives a loader no props, so the round's render
// notes the mode here first. On a landing page (/countries ...) the screen
// is there from the server's HTML on, so it has no entrance: a fade would
// show the home page first and then turn it black.
let fallbackMode = null;
let fallbackInstant = false;
const INSTANT = { animation: 'none' };
function SpaceFallback({ mode = fallbackMode, children } = {}) {
  const style = fallbackInstant ? INSTANT : undefined;
  if (quizOf(mode)?.input === 'choice') {
    return <div className="mf-quiz mf-quiz--board" style={style}><div className="mf-space mf-space--board" />{children}</div>;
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
      {children}
    </div>
  );
}
const SoloRound = dynamic(() => import('./KitRounds').then((m) => m.SoloRound), { ssr: false, loading: SpaceFallback });
const PartyRound = dynamic(() => import('./KitRounds').then((m) => m.PartyRound), {
  ssr: false,
  loading: () => <div className="wg-quiz-stage wg-quiz-party-stage" />,
});

// Set once a solo run has started on this page (client navigation keeps it,
// a reload clears it). The hub's Play shows the between-games ad only after
// that, so a player's first quiz never opens behind an ad.
let soloRunStarted = false;

// The intro's fade-out (styles/quiz.css .quizLanding--leaving).
const INTRO_OUT_MS = 220;
// Match landing-globe.webp until the live globe takes over.
const INTRO_CENTER = [15, 18];
// After Play the round has the whole screen again.
const FULL_SCREEN = { top: 0, right: 0, bottom: 0, left: 0 };
const HUB = 'quizzes';
const RUN = 'quiz';
const isHubPath = (p) => /^\/quizzes\/?$/.test(p || '');
const isQuizPath = (p) => isHubPath(p) || !!quizModeFromPath(p) || !!landingFromPath(p);
// Inputs from home: the screen state, whether URLs may be rewritten, and the
// few app services a quiz needs (ads between games, starting a party, the
// party's own Back, session for saving).
export function useQuizScreens({
  screen, setScreen, initialScreen, skipUrlSync, inGame, partyMode,
  session, onLogin, partyEnabled, startParty, joinParty, midgameAd,
}) {
  const { t: text, lang } = useTranslation('common');
  // { mode, region, islands } on the 'quiz' screen. A landing page
  // starts with its run (`landing`), so the server's HTML is already the round
  // screen and the home page never paints under it.
  // A region page (shared/modes/landings.js) is its mode with the region set.
  const landingPage = landingOf(initialScreen);
  const landingMode = QUIZ_IDS.includes(initialScreen) ? initialScreen : QUIZ_IDS.includes(landingPage?.mode) ? landingPage.mode : null;
  const sharedIslands = () => typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('islands') === '1';
  const [run, setRun] = useState(() => (landingMode ? { mode: landingMode, ...playChoice(landingMode, landingPage?.region ?? defaultRegion(landingMode, quizCountry(session)), sharedIslands()), landing: true } : null));
  const [outgoing, setOutgoing] = useState(null);
  // True until the landing effect below has set the screen.
  const bootRef = useRef(!!landingMode);
  // The hub and its guide are in the server's HTML on /quizzes.
  const hubBootRef = useRef(initialScreen === HUB);
  // A visitor who lands straight on a mode's URL first reads what the quiz is
  // (QuizIntro) over the round's own planet, which only turns until Play
  // (the kit's `standby`): one planet, from the intro into the first round.
  const [introDone, setIntroDone] = useState(!landingMode);
  const [globeVisible, setGlobeVisible] = useState(false);
  // Play starts the round at once; the intro's words fade out over it.
  const [introLeft, setIntroLeft] = useState(!landingMode);
  // The screen the intro's words cover: the planet turns above them.
  const [introInsets, setIntroInsets] = useState(null);
  // During play the planet frames itself below the question card.
  const [stageEl, setStageEl] = useState(null);
  const roundInsets = useRoundInsets(stageEl);
  const playFromIntro = useCallback(() => {
    setIntroDone(true);
    setTimeout(() => setIntroLeft(true), INTRO_OUT_MS);
  }, []);
  // Mount the selected globe under the hub's exit. Standby holds the
  // clock and input until the ad callback starts the same round.
  const [launch, setLaunch] = useState(null);
  const launchTimerRef = useRef(null);
  const screenRef = useRef(screen);
  screenRef.current = screen;
  // Counts changes of screen or run, so a callback that arrives late (after
  // an ad) can tell the player has gone somewhere else meanwhile.
  const visitRef = useRef(0);
  // The hub reopens on the mode last played.
  const lastModeRef = useRef(null);
  // The solo run's clock is running (not standby, not on its end screen).
  const [soloPlaying, setSoloPlaying] = useState(false);
  const onSoloPlaying = (playing) => {
    if (playing) soloRunStarted = true;
    setSoloPlaying(playing);
  };

  const owns = (s) => s === HUB || s === RUN;

  // Back switches screens immediately and cancels any pending Play.
  useLayoutEffect(() => () => {
    if (screen === HUB) setOutgoing(null);
    visitRef.current += 1;
    setLaunch(null);
    if (!launchTimerRef.current) return;
    clearTimeout(launchTimerRef.current);
    launchTimerRef.current = null;
  }, [screen, run]);

  // The Quizzes page's sheet has its own history entry (Back closes it); a
  // new screen takes that entry's place instead of stacking on it.
  const writeUrl = (path, state) => {
    const url = quizUrl(localizedPath(path, lang), window.location.search, state.islands);
    if (window.location.pathname + window.location.search === url) return;
    window.history[onSheetEntry() || window.history.state?.wgQuizDialog ? 'replaceState' : 'pushState'](state, '', url);
  };
  const pushUrl = (path, state) => {
    if (skipUrlSync || typeof window === 'undefined') return;
    writeUrl(path, state);
  };
  // The hub's Back: closes its sheet when one is open.
  const hubBackRef = useRef(null);
  const reviewBackRef = useRef(null);
  function openHub({ fromLanding = false } = {}) {
    if (!fromLanding) pushUrl('/quizzes', { wgQuizzes: true });
    setOutgoing(screenRef.current === RUN ? run : null);
    setRun(null);
    setScreen(HUB);
  }
  function openRun(mode, { region, islands = false, fromLanding = false } = {}) {
    if (!quizOf(mode)) return;
    const choice = playChoice(mode, region ?? defaultRegion(mode, quizCountry(session)), islands);
    if (!fromLanding) {
      const page = landingForBoard(mode, choice.region);
      pushUrl(page ? landingPath(page) : QUIZ_PATHS[mode], { wgQuiz: mode, islands: choice.region === 'all' && choice.islands });
    }
    lastModeRef.current = mode;
    setRun({ mode, ...choice });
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
      document.documentElement.classList.remove('wg-quiz-first-frame');
      lastModeRef.current = landingMode;
      setScreen(RUN);
    } else if (landingMode) openRun(landingMode, { region: landingPage?.region, islands: sharedIslands(), fromLanding: true });
  }, [initialScreen]); // eslint-disable-line react-hooks/exhaustive-deps

  // Leaving the quiz screens drops their URL (entering pushes its own).
  const prevScreenRef = useRef(screen);
  useEffect(() => {
    const prev = prevScreenRef.current;
    prevScreenRef.current = screen;
    if (owns(prev) && !owns(screen) && !skipUrlSync && typeof window !== 'undefined' && isQuizPath(withoutLocale(window.location.pathname))) {
      writeUrl('/', {});
    }
  }, [screen]); // eslint-disable-line react-hooks/exhaustive-deps

  // Warm the round screens (globe, kit CSS) while the hub is open, so Play
  // opens straight onto the globe instead of a loading frame.
  // A quiz party's lobby warms them too: a guest who joined by code never
  // saw the hub, and the countdown would open on an empty stage.
  useEffect(() => {
    if (owns(screen) || isQuizMode(partyMode)) import('./KitRounds').catch(() => {});
  }, [screen, partyMode]); // eslint-disable-line react-hooks/exhaustive-deps

  return {
    // Is this screen one of ours? (The wordmark's new-location shortcut and
    // other Street View chrome stay out of it.)
    owns,
    hasMenuWash: screen === HUB,
    // Is a run being played right now? (Portal gameplayStart / gameplayStop.)
    playing: screen === RUN && soloPlaying,
    // Did the player arrive on one of our landing pages? (No tutorial.)
    isLanding: (initial) => initial === HUB || QUIZ_IDS.includes(initial) || !!landingOf(initial),
    openHub: () => openHub(),
    // The navbar Back. True when handled.
    handleBack() {
      if (inGame && reviewBackRef.current) { reviewBackRef.current.close(); return true; }
      if (screen === RUN && !inGame) { openHub(); return true; }
      if (screen === HUB) {
        if (!hubBackRef.current?.()) setScreen('home');
        return true;
      }
      return false;
    },
    // Browser Back/Forward landed on `path`. True when handled.
    handlePopState(pathname) {
      const path = withoutLocale(pathname);
      // A multiplayer game stays on screen: put the URL back instead of
      // opening the hub or a run over it.
      if (inGame && isQuizPath(path)) {
        window.history.replaceState({}, '', localizedPath('/', lang));
        return true;
      }
      if (isHubPath(path)) { openHub({ fromLanding: true }); return true; }
      const page = landingFromPath(path);
      if (page) { openRun(page.mode, { region: page.region, fromLanding: true }); return true; }
      const mode = quizModeFromPath(path);
      if (mode) {
        openRun(mode, { islands: window.history.state?.islands ?? sharedIslands(), fromLanding: true });
        return true;
      }
      if (owns(screenRef.current)) { setRun(null); setScreen('home'); return true; }
      return false;
    },
    // Metadata for the hub and quiz landing pages, or null.
    meta() {
      if (screen === HUB || hubBootRef.current) {
        return {
          title: text('quizzesTabTitle'), desc: text('quizzesDescMeta'),
          alternatePath: localizedPath('/quizzes', lang),
          image: { path: quizShareImage(), alt: text('quizzesPreviewAlt') },
        };
      }
      if (!run || (screen !== RUN && !bootRef.current)) return null;
      const page = run.landing ? landingPage : landingForBoard(run.mode, run.region);
      const label = (part) => text(page ? landingKey(page, part) : quizKey(run.mode, part));
      const path = page ? landingPath(page) : QUIZ_PATHS[run.mode];
      return {
        title: label('TabTitle'), desc: label('DescMeta'),
        alternatePath: localizedPath(path, lang),
        image: { path: quizShareImage(page?.slug || run.mode, lang), alt: label('PreviewAlt') },
      };
    },
    // The About panel (components/aboutPanel.js) for our landing pages: the
    // page's heading, two plain paragraphs (<key>AboutP1 / P2) and links to
    // other boards in this mode or region. Null
    // on the hub, which has its own section (QuizAbout).
    about(initial) {
      const page = landingOf(initial);
      const base = page ? `quizLanding${page.key}` : QUIZ_IDS.includes(initial) ? quizKey(initial) : null;
      if (!base) return null;
      const here = page ? landingPath(page) : QUIZ_PATHS[initial];
      // (/quizzes itself is in the panel's own links.)
      const links = [
        ...QUIZ_IDS.map((id) => ({ href: QUIZ_PATHS[id], label: quizKey(id, 'Heading') })),
        ...QUIZ_LANDINGS
          .filter((l) => l.mode === (page?.mode || initial) || l.region === page?.region)
          .map((l) => ({ href: landingPath(l), label: landingKey(l, 'Heading') })),
      ].filter((l) => l.href !== here).map((link) => ({ ...link, href: localizedPath(link.href, lang) }));
      return { h1: `${base}Heading`, paragraphs: [`${base}AboutP1`, `${base}AboutP2`], faq: [], links };
    },
    // Is this party game ours to render? (Its mode is a quiz.)
    ownsParty: (gameData) => isQuizMode(gameData?.mode),
    render() {
      const fading = screen === HUB && outgoing && !launch;
      const board = (m) => quizOf(m)?.input === 'choice';
      const warming = screen === HUB && launch && !board(launch.mode);
      const solo = warming ? launch : fading ? outgoing : run && (screen === RUN || bootRef.current) ? run : null;
      const stageMode = solo?.mode;
      if (solo) {
        fallbackMode = solo.mode;
        fallbackInstant = !!solo.landing;
      }
      // Keep one dim under both screens to avoid flashing the bright photo.
      // The stage sits below the hub on Play and above it on Back.
      return (
        <>
          {(stageMode || screen === HUB || hubBootRef.current) && (
            <div className="quizzesDim" aria-hidden="true" />
          )}
          {stageMode && (
            <div
              ref={setStageEl}
              className={`wg-quiz-stage${solo?.landing || board(stageMode) ? ' wg-quiz-stage--instant' : ''}${fading ? ' wg-quiz-stage--out' : ''}`}
              data-warming={warming || undefined}
              inert={fading || warming || undefined}
              onAnimationEnd={(e) => {
                if (e.animationName === 'wgQuizStageOut') setOutgoing(null);
                if (solo.landing && e.animationName === 'mfGlobeIn') setGlobeVisible(true);
              }}
            >
              <SoloRound
                fallback={SpaceFallback}
                standby={!!warming || (!!solo.landing && !introDone)}
                introCenter={solo.landing ? INTRO_CENTER : undefined}
                insets={solo.landing && !introDone ? introInsets : (roundInsets || (solo.landing ? FULL_SCREEN : undefined))}
                insetsKeepZoom
                key={`${solo.mode}:${solo.region}:${solo.islands ? 1 : 0}`}
                mode={solo.mode}
                region={solo.region}
                islands={solo.islands}
                session={session}
                onLogin={onLogin}
                onExit={() => openHub()}
                onPlayAgainSp={(then) => midgameAd(then)}
                onPlaying={onSoloPlaying}
              />
              {solo?.landing && !introLeft && (
                <QuizIntro run={solo} page={landingPage} secret={session?.token?.secret} onLogin={onLogin} leaving={introDone} onPlay={playFromIntro} onInsets={setIntroInsets} globeVisible={globeVisible} />
              )}
            </div>
          )}
          {(screen === HUB || hubBootRef.current) && (
            <QuizzesPage
              secret={session?.token?.secret}
              onLogin={onLogin}
              countryCode={quizCountry(session)}
              partyEnabled={QUIZ_PARTIES && partyEnabled}
              fromRun={prevScreenRef.current === RUN}
              historyOk={!skipUrlSync}
              backRef={hubBackRef}
              initialMode={lastModeRef.current}
              // The ad may end long after the exit (portal builds); if the
              // player went Back meanwhile, the run must not open over home.
              onPlay={(mode, region, islands) => {
                setLaunch({ mode, ...playChoice(mode, region, islands) });
                launchTimerRef.current = setTimeout(() => {
                  launchTimerRef.current = null;
                  const visit = visitRef.current;
                  const go = () => { if (visitRef.current === visit) openRun(mode, { region, islands }); };
                  if (soloRunStarted) midgameAd(go);
                  else go();
                }, HUB_LAUNCH_MS);
              }}
              onJoinParty={(mode) => {
                lastModeRef.current = mode;
                joinParty();
              }}
              onParty={(config) => {
                lastModeRef.current = config.mode;
                setRun(null);
                return startParty(config);
              }}
            />
          )}
        </>
      );
    },
    renderParty({ multiplayerState, ws, timeOffset, backBtnPressed, blocked, leaving }) {
      return (
        <PartyRound
          reviewBackRef={reviewBackRef}
          multiplayerState={multiplayerState} ws={ws} timeOffset={timeOffset} blocked={blocked} leaving={leaving}
          session={session} backBtnPressed={backBtnPressed}
        />
      );
    },
  };
}
