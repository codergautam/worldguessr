import { useEffect, useLayoutEffect, useRef, useState } from 'react';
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
export default function useQuizLeaderboard({ secret, mode, region, islands, onPlay, busy, iconOnly, openPicker, leavePicker }) {
  const { t: text, lang } = useTranslation('common');
  const topRef = useRef(null);
  const [showTop, setShowTop] = useState(false);
  const [rows, setRows] = useState(null);
  const loadingHeight = useRef(0);
  // Ease from the five placeholders to the actual board without moving
  // the centered dialog in one frame. The dialog itself stays scrollable.
  useLayoutEffect(() => {
    if (!showTop || !topRef.current) return;
    const body = topRef.current.firstElementChild;
    if (rows === null) {
      loadingHeight.current = body.offsetHeight;
      return;
    }
    const resize = body.animate(
      [{ height: `${loadingHeight.current}px` }, { height: `${body.offsetHeight}px` }],
      { duration: 280, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' },
    );
    return () => resize.cancel();
  }, [showTop, rows]);
  useEffect(() => {
    if (!secret || !showTop) return;
    let live = true;
    setRows(null);
    fetch(window.cConfig.apiUrl + '/api/quizLeaderboard', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ secret, mode, ...playChoice(mode, region, islands) }),
    }).then(res => res.ok ? res.json() : null)
      .then(data => { if (live) setRows(data?.rows ?? false); })
      .catch(() => { if (live) setRows(false); });
    return () => { live = false; };
  }, [secret, showTop, mode, region, islands]);

  if (!secret) return { topButton: null, topDialog: null };

  const name = text(MODE_LABEL_KEYS[mode]);
  const regionName = regionLabel(mode, region, { t: text, countryName: (c) => nameFromCode(c, lang) });
  const showIslands = islandOption(mode, region);
  const quiz = quizOf(mode);
  const topButton = (
    <button type="button" className="quizTopButton" aria-haspopup="dialog" title={text('leaderboard')} aria-label={text('leaderboard') + ' ' + text('quizTopWindow')}
      onClick={() => {
        setShowTop(true);
        if (openPicker) openPicker(topRef);
        else topRef.current.showModal();
      }}>
      <IoTrophy aria-hidden="true" />
      {!iconOnly && text('leaderboard')}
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
        <p className="quizTop__window"><IoTimeOutline aria-hidden="true" />{text('quizTopWindow')}</p>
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
            return <li key={i} style={{ '--i': i }}>{NO_PROFILE_LINKS ? <div className={cls}>{cells}</div>
              : <a className={cls} href={`${navigate('/user')}?u=${encodeURIComponent(row.username)}`} target="_blank" rel="noopener noreferrer">{cells}</a>}</li>;
          })}
        </ol> : rows === null ? <div className="quizTop__list is-loading" role="status" aria-label={text('loading')}>
          {[0, 1, 2, 3, 4].map(i => <div key={i} className="quizTopRow"><b /><span /><strong /></div>)}
        </div> : rows === false ? <p className="quizTop__error" role="status">{text('quizTopError')}</p> : <div className="quizTop__empty" role="status">
          <span className="quizTop__cup"><IoTrophy aria-hidden="true" /></span>
          <h3>{text('quizTopEmpty')}</h3>
          <p>{text('quizTopEmptyHint')}</p>
          <button type="button" className="quizTop__play" disabled={busy} onClick={() => { onPlay(); topRef.current.close(); }}>
            {text('quizPlay')}<IoPlay aria-hidden="true" />
          </button>
        </div>}
      </div>
    </dialog>
  );
  return { topButton, topDialog };
}
