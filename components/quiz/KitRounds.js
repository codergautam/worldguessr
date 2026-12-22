// The round screens come from @mapfinder/quiz-kit; this file is WG's side of
// the contract: text, sounds, asset URLs, the pin, saving, and the party's
// socket and chrome. Client only (useQuizScreens loads it with ssr:false), so
// the globe engine stays out of the home bundle and never runs during prerender.

import { useEffect, useMemo, useRef, useState } from 'react';
import { QuizFind, QuizGame } from '@mapfinder/quiz-kit';
import { useTranslation } from '@/components/useTranslations';
import { asset } from '@/lib/basePath';
import sendEvent from '../utils/sendEvent';
import { partyQuizAnalytics, soloQuizAnalytics } from '../../shared/modes/quizAnalytics';
import { flagSrc, isFindMode } from '@/shared/modes/client';
import { loadQuizBoard } from '../modes/loadShapes';
import nameFromCode from '../utils/nameFromCode';
import { getSfxVolume } from '../utils/audio';
import { HIDE_ACCOUNT_UI } from '../utils/accountUi';
import { readBest, saveBest, postRun, previewRun } from './runStore';
import { cityIntel } from './cityIntel';
import { translatedHost } from './translatedHost';
import { quizRoundChip } from './quizRoundChip';
import { devQuizShortProps, QUIZ_TEST_ROUNDS } from '@/shared/dev/quizDevShort';
import QuizResults from './QuizResults';
import QuizMapGuard, { QuizLoadError } from './QuizMapGuard';
import PartyQuizRenderer from './PartyQuizRenderer';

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
function useHost(session, mode, region) {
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
  const [board, setBoard] = useState(null);
  const [attempt, retry] = useState(0);
  useEffect(() => {
    if (!mode) return;
    let live = true;
    let timer;
    const load = (again) => loadQuizBoard(mode, region).then(data => {
      if (live) setBoard({ mode, region, data });
    }).catch(() => {
      if (!live) return;
      if (again) timer = setTimeout(() => load(false), 500);
      else setBoard({ mode, region, failed: true });
    });
    load(true);
    return () => { live = false; clearTimeout(timer); };
  }, [mode, region, attempt]);
  const current = board?.mode === mode && board?.region === region ? board : null;
  const host = useMemo(() => ({
    t: text,
    lang,
    volume,
    countryName: (code) => nameFromCode(code, lang),
    flagUrl: flagSrc,
    ...current?.data,
    pinRenderer: asset('/src-v2.png'),
    hideAccountUi: HIDE_ACCOUNT_UI,
    readBest,
    saveBest,
    postRun: (run) => postRun({ session, ...run }),
    renderChip: quizRoundChip(text),
    ...translated,
  }), [text, lang, session, current, volume, translated]);
  const pending = !current?.data;
  const status = current?.failed
    ? <QuizLoadError t={text} onRetry={() => { setBoard(null); retry(n => n + 1); }} />
    : <div className="mf-banner mf-display wg-quiz-loading" role="status">{text('loading')}</div>;
  return { host, pending, status };
}

// Dev only: `?quizShort=3` makes solo runs short and `?quizShort=end-mixed`
// opens each on its end screen (shared/dev/quizDevShort.js lists them) until
// `?quizShort=0`. These runs save no best and post no run.
export const DEV_SHORT_KEY = 'wg_dev_quiz_short';
function devShort() {
  if (QUIZ_TEST_ROUNDS) return { devRounds: QUIZ_TEST_ROUNDS };
  if (process.env.NODE_ENV === 'production') return null;
  try {
    const asked = new URLSearchParams(window.location.search).get('quizShort');
    if (asked !== null) window.localStorage.setItem(DEV_SHORT_KEY, asked);
    return devQuizShortProps(window.localStorage.getItem(DEV_SHORT_KEY));
  } catch {
    return null;
  }
}
const noop = () => {};

// A singleplayer run. `onPlayAgainSp(then)` is the ad between games: the
// restart waits for it, so a race clock never runs under the ad (portals
// require play to pause). `standby`: a landing page's intro is
// over the screen, so the planet only turns and the run waits for its Play.
// `insets`: the screen the intro's words cover (the planet frames itself in
// the rest), then the room below the question card once Play is pressed
// (useRoundInsets). `insetsKeepZoom`: a change during the run keeps the
// planet's size.
export function SoloRound({ mode, region, islands, session, onLogin, fallback: Fallback, standby = false, introCenter, insets, insetsKeepZoom, onExit, onPlayAgainSp, onPlaying }) {
  const { host, pending, status } = useHost(session, mode, region);
  const [short] = useState(devShort);
  const [analytics] = useState(() => soloQuizAnalytics(sendEvent, { mode, region, islands }));
  useEffect(() => {
    if (!standby && !pending) analytics.start();
  }, [standby, pending, analytics]);
  // `onPlaying(active)`: the run is in play (portal gameplay events). False
  // in standby, on the end screen and through the ad before a replay.
  const [placement, setPlacement] = useState(null);
  const submission = useRef(0);
  const saveRun = (run) => {
    const id = ++submission.current;
    setPlacement(null);
    const guest = !session?.token?.secret;
    const request = guest ? previewRun(run) : host.postRun(run);
    request?.then(data => {
      if (!mountedRef.current || id !== submission.current) return;
      if (guest && !data) {
        setPlacement({ notice: 'quizTopError', onRetry: () => saveRun(run) });
        return;
      }
      if (!data?.rank) return;
      const onClaim = guest && onLogin ? () => onLogin(signedIn => {
        if (!mountedRef.current || id !== submission.current) return;
        const claim = ++submission.current;
        setPlacement({ notice: 'loading' });
        postRun({ session: signedIn, ...run })?.then(saved => {
          if (claim !== submission.current || !mountedRef.current) return;
          setPlacement(saved?.rank ? { rank: saved.rank }
            : { notice: saved?.success ? 'quizClaimSaved' : 'quizClaimFailed' });
        });
      }) : undefined;
      setPlacement({ rank: data.rank, guest, onClaim });
    });
  };
  const [ended, setEnded] = useState(false);
  useEffect(() => {
    onPlaying?.(!standby && !pending && !ended);
  }, [standby, pending, ended]); // eslint-disable-line react-hooks/exhaustive-deps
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
      submission.current++;
      setPlacement(null);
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
  if (pending) return <Fallback mode={mode}>{!standby && status}</Fallback>;
  const screen = (
    <Run
      {...host}
      postRun={saveRun}
      {...(short ? { ...short, saveBest: noop, postRun: noop } : null)}
      mode={mode}
      region={region}
      islands={islands}
      standby={standby}
      introCenter={introCenter}
      insets={insets}
      insetsKeepZoom={insetsKeepZoom}
      renderResults={result => <QuizResults host={host} mode={mode} region={region} islands={islands} {...placement} result={result} />}
      onExit={onExit}
      onRunEnd={() => {
        setEnded(true);
        analytics.finish();
      }}
      onPlayAgain={playAgain}
    />
  );
  return <QuizMapGuard t={host.t} standby={standby}>{screen}</QuizMapGuard>;
}

export function QuizHistory({ party, session, reviewBackRef }) {
  const { host, pending, status } = useHost(session, party.gameData.mode, party.gameData.region);
  if (pending) return <div className="wg-quiz-stage wg-quiz-party-stage">{status}</div>;
  return (
    <QuizMapGuard t={host.t}>
      <PartyQuizRenderer gameData={party.gameData} myId={party.seat} blocked {...{ host, reviewBackRef }} />
    </QuizMapGuard>
  );
}

const trackParty = partyQuizAnalytics(sendEvent);

// The same quiz globe owns play, standings and review on both platforms.
export function PartyRound({ multiplayerState, ws, timeOffset = 0, session, backBtnPressed, reviewBackRef, blocked, leaving }) {
  const gd = multiplayerState?.inGame ? multiplayerState.gameData : null;
  const { host, pending, status } = useHost(session, gd?.mode, gd?.region);
  useEffect(() => { trackParty(gd); }, [gd]);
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
  if (!gd || gd.state === 'waiting') return null;
  if (pending) return <div className="wg-quiz-stage wg-quiz-party-stage">{status}</div>;
  const send = (msg) => {
    if (ws?.readyState !== 1) return false;
    try {
      ws.send(JSON.stringify(msg));
      return true;
    } catch {
      return false;
    }
  };
  const screen = (
    <PartyQuizRenderer
      {...{ host, send, timeOffset, reviewBackRef }}
      onExit={gd.host ? () => backBtnPressed() : undefined}
      gameData={gd}
      myId={gd.myId}
      blocked={blocked || needsSync || ws?.readyState !== 1}
      leaving={leaving}
    />
  );
  return <QuizMapGuard t={host.t}>{screen}</QuizMapGuard>;
}
