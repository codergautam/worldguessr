import { useEffect, useRef, useState } from 'react';
import { IoTrophy, IoTimeOutline, IoClose, IoPlay } from 'react-icons/io5';
import { useTranslation } from '@/components/useTranslations';
import { quizOf, MODE_LABEL_KEYS } from '../modes/quizClient';
import { standingTime, standingTimeTitle, fmtBest, regionLabel, islandOption, playChoice } from '../../shared/modes/client.js';
import nameFromCode from '../utils/nameFromCode';
import CountryFlag from '../utils/countryFlag';
import { NO_PROFILE_LINKS } from '../utils/externalLinks';
import { navigate } from '@/lib/basePath';
import { partyMapImage } from '../../shared/game/partyMapImage';

// The hub places the button in different layouts and manages dialog history.
// Direct quiz pages use the same board with a regular modal like How to Play.
export default function useQuizLeaderboard({ secret, onLogin, mode, region, islands, onPlay, busy, iconOnly, buttonLabel, openPicker, leavePicker }) {
  const { t: text, lang } = useTranslation('common');
  const topRef = useRef(null);
  const [showTop, setShowTop] = useState(false);
  const [rows, setRows] = useState(null);
  useEffect(() => {
    if (!showTop) return;
    let live = true;
    setRows(null);
    fetch(window.cConfig.apiUrl + '/api/quizLeaderboard', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ secret: secret ?? undefined, mode, ...playChoice(mode, region, islands) }),
    }).then(res => res.ok ? res.json() : null)
      .then(data => { if (live) setRows(data?.rows ?? false); })
      .catch(() => { if (live) setRows(false); });
    return () => { live = false; };
  }, [secret, showTop, mode, region, islands]);

  const name = text(MODE_LABEL_KEYS[mode]);
  const regionName = regionLabel(mode, region, { t: text, countryName: (c) => nameFromCode(c, lang) });
  const showIslands = islandOption(mode, region);
  const quiz = quizOf(mode);
  const topButton = (
    <button type="button" className="quizTopButton" aria-haspopup="dialog" title={text('leaderboard')} aria-label={[buttonLabel, text('leaderboard'), text('quizTopWindow')].filter(Boolean).join(' ')}
      onClick={() => {
        setShowTop(true);
        if (openPicker) openPicker(topRef);
        else topRef.current.showModal();
      }}>
      <IoTrophy aria-hidden="true" />
      {!iconOnly && (buttonLabel || text('leaderboard'))}
    </button>
  );
  const topDialog = (
    <dialog ref={topRef} className="quizzesPage__partyEntry quizzesPage__friendsDialog quizTop" aria-labelledby="quiz-top-title"
      onClose={() => { setShowTop(false); setRows(null); leavePicker?.(); }}
      onClick={e => { if (e.target === e.currentTarget) topRef.current.close(); }}>
      <div>
        <header>
          <img className="quizTop__thumb" src={partyMapImage(null, mode, region)} alt="" />
          <div className="quizTop__title">
            <h2 id="quiz-top-title">{text('leaderboard')}</h2>
            <p>{name} ({regionName}{showIslands && islands && ', ' + text('quizIslands')})</p>
          </div>
          <button type="button" aria-label={text('close')} onClick={() => topRef.current.close()}><IoClose /></button>
        </header>
        <div className="quizTop__meta">
          <p className="quizTop__window"><IoTimeOutline aria-hidden="true" />{text('quizTopWindow')}</p>
          {!secret && onLogin && (
            <button type="button" className="quizTop__login" title={text('quizTopLogin')} onClick={() => { topRef.current.close(); onLogin(); }}>
              {text('signIn')}
            </button>
          )}
        </div>
        <div className="quizTop__results" aria-busy={rows === null}>
          <div className="quizTop__list is-loading" aria-hidden={rows !== null} role="status" aria-label={text('loading')}>
            {[0, 1, 2, 3, 4].map(i => <div key={i} className="quizTopRow"><b /><span /><strong /></div>)}
          </div>
          {rows?.length ? <ol className="quizTop__list">
            {rows.map((row, i) => {
              const cells = <>
                <b className={i < 3 ? 'is-medal' : undefined}>{i + 1}</b>
                <span>{row.countryCode && <CountryFlag countryCode={row.countryCode} marginRight="0" />}<em>{row.username}</em></span>
                <strong title={quiz.race ? standingTimeTitle(lang, row.value, rows.map(r => r.value)) : undefined}>{quiz.race ? standingTime(row.value) : fmtBest(mode, row.value)}</strong>
              </>;
              const cls = 'quizTopRow' + (row.me ? ' is-me' : '');
              // A new tab keeps the hub and this board open; builds without
              // a profile page show plain rows.
              return <li key={i}>{NO_PROFILE_LINKS ? <div className={cls}>{cells}</div>
                : <a className={cls} href={`${navigate('/user')}?u=${encodeURIComponent(row.username)}`} target="_blank" rel="noopener noreferrer">{cells}</a>}</li>;
            })}
          </ol> : rows === null ? null : rows === false ? <p className="quizTop__error" role="status">{text('quizTopError')}</p> : <div className="quizTop__empty" role="status">
            <span className="quizTop__cup"><IoTrophy aria-hidden="true" /></span>
            <h3>{text('quizTopEmpty')}</h3>
            <p>{secret && text('quizTopEmptyHint')}</p>
            <button type="button" className="quizTop__play" disabled={busy} onClick={() => { onPlay(); topRef.current.close(); }}>
              {text('quizPlay')}<IoPlay aria-hidden="true" />
            </button>
          </div>}
        </div>
      </div>
    </dialog>
  );
  return { topButton, topDialog };
}
