import React, { useEffect, useRef, useState } from 'react';
import { Clock, QuizGame, QuizRace } from '@mapfinder/quiz-kit';
import { quizOf, fmtBest } from '@/shared/modes/client';
import { canEndQuizRound } from '@/shared/modes/party';
import compass from '@/public/loader.webp';
import { standings } from '@/shared/modes/partyRaceStandings';

const CLOCK_SLOT = '\u001f';
const finishTime = (mode, ms) => `${fmtBest(mode, ms)}.${String(Math.floor(ms % 1000)).padStart(3, '0')}`;
function clockText(t, key, arg, clock) {
  const [before, after] = t(key, { [arg]: CLOCK_SLOT }).split(CLOCK_SLOT);
  return <>{before}{clock}{after}</>;
}

function Countdown({ deadline, timeOffset, t, note }) {
  const remaining = () => Math.max(1, Math.ceil((deadline - Date.now() - timeOffset) / 1000));
  const [seconds, setSeconds] = useState(remaining);
  useEffect(() => {
    let timer;
    const tick = () => {
      const left = deadline - Date.now() - timeOffset;
      const next = Math.max(1, Math.ceil(left / 1000));
      setSeconds(next);
      if (next > 1) timer = setTimeout(tick, left - (next - 1) * 1000 + 5);
    };
    tick();
    return () => clearTimeout(timer);
  }, [deadline, timeOffset]);
  return (
    <div className="wg-quiz-countdown" role="status">
      <div>
        {t('gameStartingIn', { t: seconds })}
        <span aria-hidden="true" style={{ backgroundImage: `url(${compass.src || compass})` }} />
      </div>
      <small>{note}</small>
    </div>
  );
}

function Elapsed({ mode, startAt, timeOffset }) {
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    let timer;
    const tick = () => {
      const ms = Math.max(0, Date.now() + timeOffset - startAt);
      setElapsed(ms);
      timer = setTimeout(tick, 1000 - ms % 1000);
    };
    tick();
    return () => clearTimeout(timer);
  }, [startAt, timeOffset]);
  return fmtBest(mode, elapsed);
}

function Roster({ rows, myId, t, value }) {
  return (
    <ol className="wg-quiz-roster" aria-label={t('quizPartyStandings')}>
      {rows.map((row) => (
        <li key={row.id} className={row.id === myId ? 'is-me' : undefined}>
          <span className="mf-num">{row.rank ?? '–'}</span>
          <span className="wg-quiz-roster__name">{row.username}{row.id === myId && <small> · {t('you')}</small>}</span>
          <span className="mf-num">{value(row)}</span>
        </li>
      ))}
    </ol>
  );
}

function PartyResults({ title, detail, rows, myId, t, value, onExit, onReview }) {
  return (
    <div className="mf-recapdock wg-quiz-party-results">
      <section className="mf-plate mf-recap" data-blocks-map="">
        <h2>{title}</h2>
        {detail && <p className="mf-recap__sub">{detail}</p>}
        <Roster rows={rows} myId={myId} t={t} value={value} />
        <div className="mf-recap__actions">
          {onReview && <button type="button" className="mf-btn mf-btn--secondary" onClick={onReview}>{t('roundBreakdown')}</button>}
          {onExit ? <button type="button" className="mf-btn mf-btn--primary" onClick={onExit}>{t('quizPartyBack')}</button>
            : <p className="mf-recap__sub wg-quiz-party-results__wait">{t('waitingForHostToStart')}</p>}
        </div>
      </section>
    </div>
  );
}

function CompanionProgress({ count, children, showDelta }) {
  const previous = useRef(count);
  const [pulse, setPulse] = useState({ key: 0, delta: 0 });
  useEffect(() => {
    const delta = count - previous.current;
    if (delta > 0) setPulse(({ key }) => ({ key: key + 1, delta }));
    previous.current = count;
  }, [count]);
  return (
    <span key={pulse.key} className={`mf-num wg-quiz-companions__progress${pulse.key ? ' is-advanced' : ''}`}>
      {children}
      {showDelta && pulse.delta > 0 && <small aria-hidden="true" className="wg-quiz-companions__delta">+{pulse.delta}</small>}
    </span>
  );
}

function EndRoundButton({ gameData, timeOffset, send, blocked, t }) {
  const [pending, setPending] = useState(false);
  useEffect(() => {
    if (!pending) return;
    const timer = setTimeout(() => setPending(false), 2000);
    return () => clearTimeout(timer);
  }, [pending]);
  const endRound = () => {
    if (blocked || pending || !canEndQuizRound(gameData, Date.now() + timeOffset)) return;
    const { gameId, curRound, state } = gameData;
    if (send({ type: 'forceEndRound', gameId, round: curRound, expectedPhase: state })) setPending(true);
  };
  return (
    <button type="button" className="mf-btn mf-btn--secondary wg-quiz-party-end-round" disabled={blocked || pending} onClick={endRound}>
      {t('endRound')}
    </button>
  );
}

function PartyCompanions({ rows, myId, t, value, gameId, runId, onLayerChange, raceTotal, raceClock, children }) {
  const dialog = useRef(null);
  const report = useRef(onLayerChange);
  useEffect(() => { report.current = onLayerChange; }, [onLayerChange]);
  useEffect(() => {
    const node = dialog.current;
    return () => { if (node?.open) report.current?.(false); };
  }, []);
  const me = rows.find((row) => row.id === myId);
  const active = rows.filter(row => row.id === myId || (!row.left && !row.disconnected));
  const locked = rows.filter(row => row.final).length;
  const other = active.find(row => row.id !== myId && row.final) || active.find(row => row.id !== myId);
  // Keep the leaders in rank order and reserve the last visible row for me.
  const leaders = active.slice(0, 3);
  if (me && !leaders.includes(me)) leaders[2] = me;
  const companions = raceTotal ? leaders.map(row => ({
    id: row.id, name: row.username, rank: row.rank, count: row.count, total: raceTotal,
  })) : [{
    id: other?.id ?? 'players', name: other?.username || t('players'), locked: other?.final,
    count: locked, total: rows.length,
  }];
  const standingsLabel = t('quizPartyStandings');
  const progressLabel = ({ count, total }) => raceTotal ? `${count} / ${total}` : t('quizPartyLockCount', { count, total });
  const buttonLabel = companions.map(companion => `${companion.name} · ${progressLabel(companion)}`).join(' · ');
  return (
    <div className={`wg-quiz-companions${raceTotal ? ' wg-quiz-companions--race' : ''}`} data-blocks-map="">
      <button
        type="button" className="mf-plate mf-num wg-quiz-race-standings__button"
        aria-label={`${buttonLabel} · ${standingsLabel}`}
        onClick={() => {
          dialog.current.showModal();
          report.current?.(true);
          dialog.current.querySelector('.is-me')?.scrollIntoView({ block: 'nearest' });
        }}
      >
        {raceTotal ? (
          <span className="wg-quiz-race-head">
            <span>{standingsLabel}</span>
            <span className="mf-num">{raceClock}</span>
            <span className="wg-quiz-companions__chevron" aria-hidden="true" />
          </span>
        ) : <svg className="wg-quiz-companions__people" viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
          <path strokeLinecap="round" d="M3 20v-2a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4v2m3-6a4 4 0 0 1 3 4v2M17 4a4 4 0 0 1 0 8" />
          <circle cx="9" cy="8" r="4" />
        </svg>}
        <span className="wg-quiz-companions__entries">
          {companions.map(row => (
            <span key={row.id} className={`wg-quiz-companions__entry${row.id === myId ? ' is-me' : ''}`}>
              {row.rank != null && <span className="wg-quiz-companions__rank">#{row.rank}</span>}
              <span className="wg-quiz-companions__name">{row.name}</span>
              {row.id === myId && <small>{t('you')}</small>}
              {row.locked && <span className="wg-quiz-companions__locked" aria-label={t('quizPartyLocked')}>✓</span>}
              <CompanionProgress count={row.count} showDelta={!!raceTotal}>{row.count} / {row.total}</CompanionProgress>
            </span>
          ))}
        </span>
        {!raceTotal && <span className="wg-quiz-companions__chevron" aria-hidden="true" />}
      </button>
      {children}
      <dialog
        className="mf-plate wg-quiz-race-standings__dialog" ref={dialog} aria-label={t('quizPartyStandings')}
        data-game-id={gameId} data-run-id={runId}
        onClose={() => report.current?.(false)}
        onClick={(event) => { if (event.target === event.currentTarget) dialog.current.close(); }}
      >
        <section>
          <h2>{standingsLabel}</h2>
          <Roster rows={rows} myId={myId} t={t} value={value} />
          <button type="button" className="mf-btn mf-btn--secondary" onClick={() => dialog.current.close()}>{t('close')}</button>
        </section>
      </dialog>
    </div>
  );
}

function RaceHud({ gameData, myId, timeOffset, index, total, t, onExit, onLayerChange }) {
  const { race, state, mode, gameId, runId } = gameData;
  const players = new Map((gameData.players || []).map(player => [player.id, player]));
  const rows = (race.standings || standings(race)).map(row => ({
    ...row, username: row.username || players.get(row.id)?.username, disconnected: players.get(row.id)?.disconnected,
  }));
  const me = rows.find((row) => row.id === myId);
  const first = rows.find((row) => row.elapsedMs != null);
  const clock = <Clock deadline={race.deadlineAt} offset={timeOffset} suffix="s" />;
  const timeLeft = clockText(t, 'quizPartyTimeLeft', 'time', clock);
  const value = (row) => row.elapsedMs != null ? finishTime(mode, row.elapsedMs) : row.left ? `${row.count} / ${total} · ${t('quizPartyLeft')}` : `${row.count} / ${total}`;
  const [showClosing, setShowClosing] = useState(false);
  useEffect(() => {
    if (first?.elapsedMs == null || state === 'end') return undefined;
    const remaining = race.startAt + first.elapsedMs + 3000 - (Date.now() + timeOffset);
    if (remaining <= 0) return undefined;
    setShowClosing(true);
    const timer = setTimeout(() => setShowClosing(false), remaining);
    return () => clearTimeout(timer);
  }, [race.startAt, first?.elapsedMs, state, timeOffset]);

  if (state === 'end') {
    const tied = first && rows.some(row => row !== first && row.elapsedMs != null && row.rank === first.rank);
    const detail = tied ? t('quizPartyTie') : first ? t('quizPartyWon', { name: first.username }) : t('quizPartyTimesUp');
    return <PartyResults title={t('quizPartyStandings')} {...{ detail, rows, myId, t, value, onExit }} />;
  }

  if (state === 'getready') {
    return <Countdown deadline={race.startAt} {...{ timeOffset, t }} note={t('quizPartyRaceTargets', { count: total })} />;
  }

  const raceClock = me?.elapsedMs != null ? finishTime(mode, me.elapsedMs) : first ? timeLeft
    : <Elapsed mode={mode} startAt={race.startAt} {...{ timeOffset }} />;
  return (
    <>
      <div className="mf-quiz__chip wg-quiz-race-compact">
        <div className="mf-chip mf-quiz-chip">
          <span className="mf-quiz-chip__count mf-num">{index} / {total}</span>
          <span className="mf-quiz-chip__row mf-num">{raceClock}</span>
        </div>
      </div>
      <PartyCompanions {...{ rows, myId, t, value, gameId, runId, onLayerChange, raceClock }} raceTotal={total} />
      {showClosing && first && <div className="wg-quiz-closing mf-plate" role="status">{t('quizPartyFinished', { name: first.username })} · {timeLeft}</div>}
    </>
  );
}

export default function PartyQuizRenderer({ gameData, myId, timeOffset = 0, blocked = false, host, send, onExit, onReview, onLayerChange }) {
  const spec = quizOf(gameData?.mode);
  if (!spec || !gameData.runId || gameData.state === 'waiting') return null;
  const { gameId, runId, mode, region, race, players, state } = gameData;
  const { t } = host;
  const key = `${gameId}:${runId}`;
  const sendGame = (msg) => {
    if (blocked || state !== 'guess') return false;
    return send({ ...msg, runId }) === true;
  };

  if (spec.race) {
    const total = Array.isArray(race?.order) ? race.order.length : 0;
    if (race?.runId !== runId || !total ||
        (gameData.raceCount ?? total) !== total || (race.raceCount ?? total) !== total) {
      return <div className="wg-quiz-stage wg-quiz-party-stage"><div className="mf-banner mf-display" role="status">{t('loading')}</div></div>;
    }
    const seat = race.seats?.find(row => row.id === myId);
    const confirmed = race.progress?.[myId] ?? 0;
    const canPick = () => {
      const now = Date.now() + timeOffset;
      return !blocked && state === 'guess' && !!seat && !seat.left && seat.elapsedMs == null && now >= race.startAt && now < race.deadlineAt;
    };
    const controller = {
      runId,
      order: race.order,
      confirmed,
      snapshotVersion: race.snapshotVersion,
      playing: state === 'guess',
      ended: state === 'end',
      blocked,
      canPick,
      sendPick: (index, choice) => canPick() && race.order[index] === choice && sendGame({ type: 'racePick', index, choice }),
      renderStatus: (index) => <RaceHud {...{ gameData, myId, timeOffset, index, total, t, onExit, onLayerChange }} />,
    };
    return <div className="wg-quiz-stage wg-quiz-party-stage"><QuizRace {...host} key={key} {...{ mode, region }} islands={gameData.islands} party={controller} /></div>;
  }

  const source = state === 'end' ? gameData.finalPlayers || players : players;
  const rows = [...(source || [])].sort((a, b) => (b.score ?? 0) - (a.score ?? 0))
    .map((p, _, sorted) => ({ ...p, rank: sorted.findIndex(row => (row.score ?? 0) === (p.score ?? 0)) + 1 }));
  const value = (p) => (p.score ?? 0).toLocaleString(host.lang);
  const mp = {
    state: gameData,
    myId,
    timeOffset,
    blocked,
    send: sendGame,
    renderPlayers: () => <Roster {...{ rows, myId, t, value }} />,
    renderLivePlayers: () => (
      <PartyCompanions {...{ rows, myId, t, gameId, runId, onLayerChange }} value={p => p.final ? t('quizPartyLocked') : t('waiting')}>
        {canEndQuizRound(gameData, Date.now() + timeOffset) && (
          <EndRoundButton key={gameData.curRound} {...{ gameData, timeOffset, blocked, t }} send={sendGame} />
        )}
      </PartyCompanions>
    ),
    renderBanner: () => <Countdown deadline={gameData.nextEvtTime} {...{ timeOffset, t }} note={t('quizPartyOnePin')} />,
    renderEnd: () => (
      <PartyResults title={t('finalScores')} {...{ rows, myId, t, value, onExit }}
        onReview={gameData.roundHistory?.length ? onReview : undefined} />
    ),
  };
  return <div className="wg-quiz-stage wg-quiz-party-stage"><QuizGame {...host} key={key} {...{ mode, region, mp }} /></div>;
}
