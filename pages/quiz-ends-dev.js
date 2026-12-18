// Dev only: finished party quizzes from fake data (shared/dev/quizEndFixtures.js)
// drawn by the real PartyRound, plus the solo run setting (short runs, or runs
// that open on their end screen) and links to each solo quiz. Production
// builds render nothing here and leave the quiz code out of this page.
import { useEffect, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { QUIZ_END_SCENARIOS, quizEndGameData } from '@/shared/dev/quizEndFixtures';
import { DEV_QUIZ_SHORT_OPTIONS } from '@/shared/dev/quizDevShort';

const DEV = process.env.NODE_ENV !== 'production';
const PartyRound = DEV ? dynamic(() => import('@/components/quiz/KitRounds').then(m => m.PartyRound), { ssr: false }) : null;
const SOLO = ['countries', 'shapes', 'capitals', 'states'];
const SHORT_KEY = 'wg_dev_quiz_short';

const bar = {
  position: 'fixed', left: 8, bottom: 8, zIndex: 100001, display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center',
  maxWidth: 'calc(100vw - 16px)', padding: '6px 8px', borderRadius: 8, background: 'rgba(0,0,0,0.75)', color: '#fff',
  font: '12px Lexend, sans-serif',
};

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
  const gameData = useMemo(() => quizEndGameData(id, { host }), [id, host, run]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!DEV) return null;
  return (
    <div style={{ position: 'fixed', inset: 0, background: '#0c291b' }}>
      <PartyRound
        key={`${id}:${host}:${run}`}
        multiplayerState={{ inGame: true, gameData }} ws={null} timeOffset={0} blocked={false}
        session={null} options={{}} backBtnPressed={() => setRun(r => r + 1)} reviewBackRef={reviewBackRef}
      />
      {hidden ? (
        <button type="button" style={bar} onClick={() => setHidden(false)}>dev</button>
      ) : (
        <div style={bar}>
          <select value={id} onChange={e => setId(e.target.value)}>
            {QUIZ_END_SCENARIOS.map(s => <option key={s.id} value={s.id}>{s.label}</option>)}
          </select>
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
