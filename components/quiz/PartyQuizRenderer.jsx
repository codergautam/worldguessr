import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Clock, QuizGame, QuizRace } from '@mapfinder/quiz-kit';
import { finishTime, fmtRaceTime } from '@/shared/modes/client';
import { canEndQuizRound, partyQuizOf, RACE_CLOSING_MS } from '@/shared/modes/party';
import compass from '@/public/loader.webp';
import { standings } from '@/shared/modes/partyRaceStandings';
import { quizRunTitle } from './QuizResults';

const CLOCK_SLOT = '\u001f';
function clockText(t, key, arg, clock) {
  const [before, after] = t(key, { [arg]: CLOCK_SLOT }).split(CLOCK_SLOT);
  return <><span className="wg-quiz-time-label">{before}</span>{clock}<span className="wg-quiz-time-label">{after}</span></>;
}

function Countdown({ deadline, timeOffset, t }) {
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
      {t('gameStartingIn', { t: seconds })}
      <span aria-hidden="true" style={{ backgroundImage: `url(${compass.src || compass})` }} />
    </div>
  );
}

function Elapsed({ startAt, timeOffset }) {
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
  return fmtRaceTime(elapsed);
}

const MEDALS = [null, 'gold', 'silver', 'bronze'];

function Roster({ rows, myId, t, value }) {
  return (
    <ol className="wg-quiz-roster" aria-label={t('quizPartyStandings')}>
      {rows.map((row) => (
        <li key={row.id} className={row.id === myId ? 'is-me' : undefined} data-medal={MEDALS[row.rank] || undefined}>
          <span className="mf-num">{row.rank ?? ''}</span>
          <span className="wg-quiz-roster__name">{row.id === myId ? t('you') : row.username}</span>
          <span className="mf-num">{value(row)}</span>
        </li>
      ))}
    </ol>
  );
}

// "2nd": Intl picks the language's ordinal form, each a quizPlace_<form> string.
function ordinal({ t, lang }, n) {
  return t(`quizPlace_${new Intl.PluralRules(lang, { type: 'ordinal' }).select(n)}`, { n });
}

// A gap between finish times: tenths under a minute ("17.4s", at least
// "0.1s"), else "1:05".
function timeGap(lang, ms) {
  const tenths = Math.max(1, Math.round(ms / 100));
  if (tenths >= 600) return fmtRaceTime(ms);
  return `${(tenths / 10).toLocaleString(lang, { minimumFractionDigits: 1, maximumFractionDigits: 1 })}s`;
}

// This player's place and one sentence about it, or (for someone not in
// the standings) who won. `gap(a, b)`: how far row a is ahead of row b;
// `unfinished(row)`: a race row's sentence when it did not finish;
// `alone(row)`: the sentence when nobody else is left.
function outcome(host, rows, myId, gap, unfinished, alone) {
  const { t } = host;
  const me = rows.find(row => row.id === myId && !row.left);
  const top = rows[0];
  // In a race only finishers can tie: equal counts at the time limit do not.
  const tied = rows.filter(row => row.rank === 1).length > 1 && !(top && unfinished(top));
  if (!me) return { detail: tied ? t('quizPartyTie') : top && !unfinished(top) ? t('quizPartyWon', { name: top.username }) : t('quizPartyTimesUp') };
  const place = ordinal(host, me.rank);
  if (me.rank !== 1) return { place, detail: unfinished(me) ?? t('quizPartyBehind', { gap: gap(top, me), name: top.username }) };
  if (tied) return { place, detail: t('quizPartyTie') };
  const next = rows[1];
  if (!next) return { place, detail: unfinished(me) ?? alone(me) };
  return { place, detail: unfinished(me) ?? (unfinished(next) ? t('quizPartyYouWon') : t('quizPartyWonBy', { gap: gap(me, next) })) };
}

function PartyResults({ title, place, detail, rows, myId, t, value, onExit, onReview }) {
  return (
    <div className="mf-recapdock wg-quiz-party-results">
      <section className="mf-plate mf-recap" data-blocks-map="">
        <h2>{title}</h2>
        {place && <p className="wg-quiz-party-results__place">{place}</p>}
        {detail && <p className="wg-quiz-party-results__detail">{detail}</p>}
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

function PartyCompanions({ rows, myId, t, value, gameId, runId, onLayerChange, raceTotal, raceClock, raceClockLabel, children }) {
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
  const leaders = active.slice(0, 5);
  if (me && !leaders.includes(me)) leaders.push(me);
  const companions = raceTotal ? leaders.map(row => ({
    id: row.id, name: row.username, rank: row.rank, count: row.count, total: raceTotal,
  })) : [{ id: 'players', name: t('quizPartyLockCount', { count: locked, total: rows.length }) }];
  const standingsLabel = t('quizPartyStandings');
  return (
    <div className={`wg-quiz-companions${raceTotal ? ' wg-quiz-companions--race' : ''}`} data-blocks-map="">
      <button
        type="button" className="mf-plate mf-num wg-quiz-race-standings__button"
        aria-haspopup="dialog"
        aria-label={raceTotal ? undefined : `${companions[0].name} · ${standingsLabel}`}
        onClick={() => {
          dialog.current.showModal();
          report.current?.(true);
          dialog.current.querySelector('.is-me')?.scrollIntoView({ block: 'nearest' });
        }}
      >
        {raceTotal ? (
          <span className="wg-quiz-race-head">
            <span className="wg-quiz-race-title">{standingsLabel}</span>
            {me?.rank != null && (
              <span className="wg-quiz-race-compact"><small>{t('quizPartyPlace')}</small>#{me.rank}</span>
            )}
            <span className="wg-quiz-race-compact">
              <small>{t('quizPartyFound')}</small>
              {me?.count ?? 0} / {raceTotal}
            </span>
            <span className="mf-num"><small>{raceClockLabel}</small><span>{raceClock}</span></span>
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
              {raceTotal && <CompanionProgress count={row.count} showDelta>{row.count} / {row.total}</CompanionProgress>}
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

function RaceHud({ gameData, myId, timeOffset, total, host, onExit, onLayerChange }) {
  const { t } = host;
  const { race, state, gameId, runId } = gameData;
  const players = new Map((gameData.players || []).map(player => [player.id, player]));
  const rows = (race.standings || standings(race)).map(row => ({
    ...row, username: row.username || players.get(row.id)?.username, disconnected: players.get(row.id)?.disconnected,
  }));
  const me = rows.find((row) => row.id === myId);
  const first = rows.find((row) => row.elapsedMs != null);
  // Only the server knows whose reconnect grace has expired. Count down
  // the final minute of its deadline, including an unshortened hard limit.
  const closingAt = race.deadlineAt - RACE_CLOSING_MS;
  const [reached, setReached] = useState(null);
  const closing = race.deadlineAt < race.hardDeadlineAt || (race.hardDeadlineAt != null &&
    (reached === closingAt || Date.now() + timeOffset >= closingAt));
  useEffect(() => {
    if (closing || state !== 'guess' || race.hardDeadlineAt == null) return;
    const timer = setTimeout(() => setReached(closingAt), closingAt - Date.now() - timeOffset);
    return () => clearTimeout(timer);
  }, [closing, closingAt, state, timeOffset, race.hardDeadlineAt]);
  const closer = race.deadlineAt < race.hardDeadlineAt
    ? rows.find(row => row.elapsedMs != null && race.startAt + row.elapsedMs === closingAt) : null;
  const clock = <Clock deadline={race.deadlineAt} offset={timeOffset} suffix="s" />;
  const timeLeft = clockText(t, 'quizPartyTimeLeft', 'time', clock);
  const value = (row) => row.elapsedMs != null ? finishTime(row.elapsedMs) : row.left ? t('quizPartyLeftEarly') : `${row.count} / ${total}`;
  const [showClosing, setShowClosing] = useState(false);
  useEffect(() => {
    if (!closing || state === 'end') return undefined;
    const remaining = closingAt + 3000 - (Date.now() + timeOffset);
    if (remaining <= 0) return undefined;
    setShowClosing(true);
    const timer = setTimeout(() => setShowClosing(false), remaining);
    return () => clearTimeout(timer);
  }, [closing, closingAt, state, timeOffset]);

  if (state === 'end') {
    // A leaver who finished keeps their place; one who did not has none.
    const ranked = rows.filter(row => !row.left || row.elapsedMs != null);
    const { place, detail } = outcome(host, ranked, myId, (a, b) => timeGap(host.lang, b.elapsedMs - a.elapsedMs), (row) => {
      if (row.elapsedMs != null) return null;
      if (first || row.rank !== 1) return t('quizPartyToGo', { count: total - row.count });
      return row.count ? t('quizPartyMostFound') : t('quizPartyTimesUp');
    }, () => t('quizPartyYouWon'));
    const endValue = (row) => row.elapsedMs != null ? finishTime(row.elapsedMs)
      : row.left ? t('quizPartyLeftEarly') : t('quizPartyFoundCount', { count: row.count });
    return <PartyResults title={quizRunTitle(host, gameData.mode, gameData.region, gameData.islands)} value={endValue}
      {...{ place, detail, rows, myId, t, onExit }} />;
  }

  if (state === 'getready') {
    return <Countdown deadline={race.startAt} {...{ timeOffset, t }} />;
  }

  const raceClock = me?.elapsedMs != null ? fmtRaceTime(me.elapsedMs) : closing ? timeLeft
    : <Elapsed startAt={race.startAt} {...{ timeOffset }} />;
  const raceClockLabel = t(closing && me?.elapsedMs == null ? 'quizPartyRemaining' : 'time');
  return (
    <>
      <PartyCompanions {...{ rows, myId, t, value, gameId, runId, onLayerChange, raceClock, raceClockLabel }} raceTotal={total} />
      {showClosing && closer && <div className="wg-quiz-closing mf-plate" role="status">{t('quizPartyFinished', { name: closer.username })} · {timeLeft}</div>}
    </>
  );
}

// After a drop, how long the resent race picks keep their finds on screen
// before the server's own count decides again.
const RESEND_CONFIRM_MS = 3000;

// `leaving`: the party is going back to its lobby; the stage fades out.
export default function PartyQuizRenderer({ gameData, myId, timeOffset = 0, blocked = false, leaving = false, host, send, onExit, onReview, onLayerChange }) {
  const spec = partyQuizOf(gameData?.mode);
  const { gameId, runId, mode, region, race, state, curRound } = gameData ?? {};
  const key = `${gameId}:${runId}`;
  const sendGame = (msg) => {
    if (blocked || state !== 'guess') return false;
    return send({ ...msg, runId }) === true;
  };
  // What this player sent that the server has not confirmed. A drop can lose
  // it, so it goes out again once the room is back: the race picks in order
  // (the server takes only its next index, so a repeat is ignored) and the
  // round's last pin. Until then the picks stay found on screen.
  const unsent = useRef({ key, picks: [], place: null });
  if (unsent.current.key !== key) unsent.current = { key, picks: [], place: null };
  const wasBlocked = useRef(blocked);
  const [resending, setResending] = useState(false);
  useEffect(() => {
    const resumed = wasBlocked.current && !blocked;
    wasBlocked.current = blocked;
    if (!resumed || state !== 'guess') return;
    const { picks, place } = unsent.current;
    picks.forEach(({ index, choice }) => sendGame({ type: 'racePick', index, choice }));
    if (place?.round === curRound && !gameData.players?.find(p => p.id === myId)?.final) {
      // The server scores the last pin it was sent before a lock (Game.js setGuess).
      if (place.final) sendGame({ ...place, final: false });
      sendGame(place);
    }
    if (!picks.length) return;
    setResending(true);
    const timer = setTimeout(() => setResending(false), RESEND_CONFIRM_MS);
    return () => {
      clearTimeout(timer);
      setResending(false);
    };
  }, [blocked]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!spec || !runId || state === 'waiting') return null;
  const { t } = host;

  if (spec.race) {
    const total = Array.isArray(race?.order) ? race.order.length : 0;
    if (race?.runId !== runId || !total ||
        (gameData.raceCount ?? total) !== total || (race.raceCount ?? total) !== total) {
      return <div className="wg-quiz-stage wg-quiz-party-stage" data-leaving={leaving || undefined}><div className="mf-banner mf-display" role="status">{t('loading')}</div></div>;
    }
    const seat = race.seats?.find(row => row.id === myId);
    const counted = race.progress?.[myId] ?? 0;
    const picks = state === 'guess' ? unsent.current.picks.filter(pick => pick.index >= counted) : [];
    unsent.current.picks = picks;
    // wasBlocked is still true in the render that unblocks: the kit reconciles
    // in that commit, before the resend effect runs.
    const holding = blocked || resending || wasBlocked.current;
    const confirmed = holding && picks[0]?.index === counted ? counted + picks.length : counted;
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
      sendPick: (index, choice) => {
        if (!canPick() || race.order[index] !== choice || !sendGame({ type: 'racePick', index, choice })) return false;
        unsent.current.picks.push({ index, choice });
        return true;
      },
      renderStatus: () => <RaceHud {...{ gameData, myId, timeOffset, total, host, onExit, onLayerChange }} />,
    };
    return <div className="wg-quiz-stage wg-quiz-party-stage" data-leaving={leaving || undefined} inert={leaving}><QuizRace {...host} key={key} {...{ mode, region }} islands={gameData.islands} party={controller} /></div>;
  }

  const sendScored = (msg) => {
    if (!sendGame(msg)) return false;
    if (msg.type === 'place') unsent.current.place = { ...msg, round: curRound };
    return true;
  };
  return <ScoredParty key={key} {...{ gameData, myId, timeOffset, blocked, leaving, host, onExit, onReview, onLayerChange }}
    sendGame={sendScored} place={unsent.current.place} />;
}

function ScoredParty({ gameData: live, myId, timeOffset, blocked, leaving, host, sendGame, place, onExit, onReview, onLayerChange }) {
  // The kit removes the controls on reveal. Keep the last complete prompt
  // during its exit, while sendGame already rejects input for the ended round.
  const [prompt, setPrompt] = useState(null);
  useEffect(() => {
    if (live.state === 'guess') setPrompt(live);
  }, [live]);
  const exiting = live.state !== 'guess' && !!prompt;
  useEffect(() => {
    if (!exiting) return;
    const timer = setTimeout(() => setPrompt(null), 240);
    return () => clearTimeout(timer);
  }, [exiting]);
  // The kit drops the facts card as the next round starts. Keep that reveal
  // for the card's exit, as a solo run plays it.
  const [reveal, setReveal] = useState(null);
  useEffect(() => {
    if (live.state === 'getready' && live.curRound > 1) setReveal(live);
  }, [live]);
  const factsExit = live.state === 'guess' && reveal?.curRound === live.curRound;
  useEffect(() => {
    if (!factsExit) return;
    const timer = setTimeout(() => setReveal(null), 420);
    return () => clearTimeout(timer);
  }, [factsExit]);
  const shown = exiting ? prompt : factsExit ? reveal : live;
  // The pin this player sent last stays on the map through a drop, which
  // took it off the kit's screen, until the server has it.
  // Once everyone has locked in the server ends the round within a second:
  // the chip stops its clock rather than flash a red last second.
  const gameData = useMemo(() => {
    const room = shown.state === 'guess' && place?.round === shown.curRound
      ? { ...shown, players: shown.players?.map(p => (p.id === myId && !p.final ? { ...p, latLong: place.latLong, final: place.final } : p)) }
      : shown;
    return room.state === 'guess' && room.players?.length && room.players.every(p => p.final) ? { ...room, nextEvtTime: null } : room;
  }, [shown, place, myId]);
  const { gameId, runId, mode, region, players, state } = gameData;
  const { t } = host;
  // The standings as the run ended. A player leaving the end screen removes
  // their seat from players; that must not reshuffle everyone's place.
  const endPlayers = useRef(null);
  if (state === 'end' && !endPlayers.current) endPlayers.current = gameData.finalPlayers || players;
  const source = state === 'end' ? endPlayers.current : players;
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
    renderBanner: () => <Countdown deadline={gameData.nextEvtTime} {...{ timeOffset, t }} />,
    renderEnd: () => (
      <PartyResults title={quizRunTitle(host, mode, region, gameData.islands)} {...{ rows, myId, t, value, onExit }}
        {...outcome(host, rows, myId, (a, b) => t('quizPartyPoints', { points: value({ score: (a.score ?? 0) - (b.score ?? 0) }) }),
          () => null, (me) => t('quizPartyPoints', { points: value(me) }))}
        onReview={gameData.roundHistory?.length ? onReview : undefined} />
    ),
  };
  return (
    <div className="wg-quiz-stage wg-quiz-party-stage" data-prompt-exit={exiting || undefined} data-facts-exit={factsExit || undefined}
      data-leaving={leaving || undefined} inert={exiting || leaving}>
      <QuizGame {...host} {...{ mode, region, mp }} />
    </div>
  );
}
