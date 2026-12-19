// Dev only: finished party quizzes from fake data (shared/dev/quizEndFixtures.js)
// drawn by the real PartyRound or, with "history", saved as /api/gameDetails
// returns them and opened in the real History view, plus the solo run setting
// (short runs, or runs that open on their end screen) and links to each solo
// quiz. Production
// builds render nothing here and leave the quiz code out of this page.
import { useEffect, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { QUIZ_END_SCENARIOS, quizEndGameData } from '@/shared/dev/quizEndFixtures';
import { DEV_QUIZ_SHORT_OPTIONS } from '@/shared/dev/quizDevShort';

const DEV = process.env.NODE_ENV !== 'production';
const PartyRound = DEV ? dynamic(() => import('@/components/quiz/KitRounds').then(m => m.PartyRound), { ssr: false }) : null;
const HistoricalGameView = DEV ? dynamic(() => import('@/components/historicalGameView'), { ssr: false }) : null;
const SOLO_RACE = 'solo-race';
const SOLO = ['countries', 'shapes', 'capitals', 'states'];
const SHORT_KEY = 'wg_dev_quiz_short';

const bar = {
  position: 'fixed', left: 8, bottom: 8, zIndex: 100001, display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center',
  maxWidth: 'calc(100vw - 16px)', padding: '6px 8px', borderRadius: 8, background: 'rgba(0,0,0,0.75)', color: '#fff',
  font: '12px Lexend, sans-serif',
};

// A finished fixture as /api/gameDetails returns it once saved. `solo`: this
// player's seat alone, saved as a solo race with a tier per find.
function savedGame(gd, solo) {
  const settings = { mode: gd.mode, region: gd.region, islands: gd.islands, rounds: gd.race ? gd.race.raceCount : gd.rounds };
  const base = { gameId: gd.gameId, currentUserId: gd.myId, settings, rounds: [] };
  if (gd.race) {
    settings.raceOrder = gd.race.order;
    const rows = gd.race.standings.filter(row => !solo || row.id === gd.myId);
    const players = rows.map((row, i) => ({
      playerId: row.id, username: row.username, totalPoints: 0, finalRank: row.rank ?? i + 1,
      race: { count: row.count, elapsedMs: row.elapsedMs, findMs: row.findMs, left: row.left,
        ...(solo && { tiers: gd.race.order.map((_, k) => 'fffwfm'[k % 6]).join('') }) },
    }));
    return { ...base, gameType: solo ? 'singleplayer' : 'private_multiplayer', players };
  }
  return {
    ...base,
    gameType: 'private_multiplayer',
    players: gd.players.map(p => ({ playerId: p.id, username: p.username, totalPoints: p.score })),
    rounds: gd.roundHistory.map(r => ({
      location: r.location,
      allGuesses: Object.entries(r.players).map(([id, p]) => ({
        playerId: id, username: p.username, guessLat: p.lat, guessLong: p.long, points: p.points,
      })),
    })),
  };
}

// Answers the History view's /api/gameDetails with `game` after a network-like delay.
function useFakeGameDetails(game) {
  useEffect(() => {
    if (!game) return undefined;
    const real = window.fetch;
    window.cConfig = window.cConfig || { apiUrl: window.location.origin };
    window.fetch = (url, opts) => (String(url).endsWith('/api/gameDetails')
      ? new Promise(done => setTimeout(() => done(new Response(JSON.stringify({ game }), { status: 200 })), 500))
      : real(url, opts));
    return () => { window.fetch = real; };
  }, [game]);
}

export default function QuizEnds() {
  const [id, setId] = useState(QUIZ_END_SCENARIOS[0].id);
  const [host, setHost] = useState(true);
  const [run, setRun] = useState(0);
  const [hidden, setHidden] = useState(false);
  const [short, setShort] = useState('0');
  useEffect(() => {
    try { setShort(window.localStorage.getItem(SHORT_KEY) || '0'); } catch {}
  }, []);
  const pickShort = (value) => {
    setShort(value);
    try { window.localStorage.setItem(SHORT_KEY, value); } catch {}
  };
  const reviewBackRef = useRef(null);
  const [history, setHistory] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const solo = id === SOLO_RACE;
  const gameData = useMemo(() => quizEndGameData(solo ? 'countries-2-win' : id, { host }), [id, host, run]); // eslint-disable-line react-hooks/exhaustive-deps
  const saved = useMemo(() => (history ? savedGame(gameData, solo) : null), [history, gameData, solo]);
  useFakeGameDetails(saved);
  // The History list's row for it: what the view knows before details load.
  const savedRef = useMemo(() => saved && {
    gameId: saved.gameId, gameType: saved.gameType, settings: { mode: saved.settings.mode },
    userStats: { race: solo ? { replay: true } : undefined },
  }, [saved, solo]);
  const devSession = useMemo(() => ({ token: { secret: 'dev' } }), []);
  if (!DEV) return null;
  return (
    <div style={{ position: 'fixed', inset: 0, background: '#0c291b' }}>
      {history ? (
        historyOpen ? (
          <HistoricalGameView key={`${id}:${run}`} game={savedRef} session={devSession}
            options={{}} onBack={() => setHistoryOpen(false)} />
        ) : (
          <button type="button" style={{ position: 'absolute', top: '40%', left: '50%', transform: 'translateX(-50%)', font: '16px Lexend, sans-serif', padding: '12px 20px' }}
            onClick={() => setHistoryOpen(true)}>Open from History</button>
        )
      ) : (
        <PartyRound
          key={`${id}:${host}:${run}`}
          multiplayerState={{ inGame: true, gameData }} ws={null} timeOffset={0} blocked={false}
          session={null} options={{}} backBtnPressed={() => setRun(r => r + 1)} reviewBackRef={reviewBackRef}
        />
      )}
      {hidden ? (
        <button type="button" style={bar} onClick={() => setHidden(false)}>dev</button>
      ) : (
        <div style={bar}>
          <select value={id} onChange={e => setId(e.target.value)}>
            {QUIZ_END_SCENARIOS.map(s => <option key={s.id} value={s.id}>{s.label}</option>)}
            {history && <option value={SOLO_RACE}>Countries solo race</option>}
          </select>
          <label><input type="checkbox" checked={history} onChange={e => { setHistory(e.target.checked); setHistoryOpen(false); }} /> history</label>
          <label><input type="checkbox" checked={host} onChange={e => setHost(e.target.checked)} /> host</label>
          <button type="button" onClick={() => setRun(r => r + 1)}>replay</button>
          <label>solo <select value={short} onChange={e => pickShort(e.target.value)}>
            {DEV_QUIZ_SHORT_OPTIONS.map(v => <option key={v} value={v}>{v === '0' ? 'off' : v === '3' ? '3 rounds' : v}</option>)}
          </select></label>
          {SOLO.map(mode => <a key={mode} href={`/quizzes/${mode}?quizShort=${short}`} style={{ color: '#a7efbc' }}>{mode}</a>)}
          <button type="button" onClick={() => setHidden(true)}>hide</button>
        </div>
      )}
    </div>
  );
}
