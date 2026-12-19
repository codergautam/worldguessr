import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Clock, loadCountryData, QUIZ_COUNTRY_BY_CODE, QuizGame, QuizGlobe, QuizRace, raceSecs, useConfetti, useEndConfetti } from '@mapfinder/quiz-kit';
import { haversineKm } from '@/shared/modes/score';
import { finishTime, fmtRaceTime, standingTime, standingTimeTitle } from '@/shared/modes/client';
import { canEndQuizRound, partyQuizOf, RACE_CLOSING_MS } from '@/shared/modes/party';
import compass from '@/public/loader.webp';
import { standings } from '@/shared/modes/partyRaceStandings';
import { QuizReview, quizRunTitle } from './QuizResults';
import AnimatedCounter from '@/components/AnimatedCounter';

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

// A total counting up with the round chip's own counter, so a standings row
// and the chip read the same number through the flight. A hidden copy of the
// final number holds the width while it counts. `from`: the value on mount.
function Score({ n, from = n, duration, increment }) {
  const [value, setValue] = useState(from);
  useEffect(() => { setValue(n); }, [n]);
  return (
    <span className="wg-quiz-roll">
      <span aria-hidden="true">{n >= 1000 ? n.toLocaleString() : n}</span>
      <AnimatedCounter value={value} duration={duration} showIncrement={!!increment} />
    </span>
  );
}

// This player's place: it pops, green when they climbed and red when they
// dropped.
function Place({ rank }) {
  const previous = useRef(rank);
  const node = useRef(null);
  useEffect(() => {
    const el = node.current;
    if (el && rank != null && previous.current != null && rank !== previous.current) {
      el.dataset.move = rank < previous.current ? 'up' : 'down';
      el.style.animation = 'none';
      void el.offsetWidth;
      el.style.animation = '';
    }
    previous.current = rank;
  }, [rank]);
  return <span ref={node} className="wg-quiz-place">#{rank ?? '–'}</span>;
}

// Rows of a standings list (children of `ref` marked data-flip with their
// id) slide to their new places when the order changes; a row new to the
// list rises in from below it. A row whose place improved rises above the
// others with a glow and a "▲2" badge for the places it gained (`rows`: the
// full standings, so a climb into a shortened list counts every place); one
// whose place got worse dims red. Positions are read relative to the list,
// minus any slide in flight, so a reorder mid-slide continues from where the
// row is. A list hidden on the previous render has no positions to slide from.
const FLIP_MS = 750;
function useRankFlip(ref, rows) {
  const last = useRef(null);
  useLayoutEffect(() => {
    const box = ref.current;
    if (!box) return;
    const ranks = new Map(rows.map(row => [row.id, row.rank]));
    const prev = last.current;
    const frame = box.getBoundingClientRect();
    last.current = { ranks, tops: new Map(), order: [], height: frame.height };
    box.querySelectorAll(':scope > [data-flip]').forEach((node, index) => {
      const id = node.dataset.flip;
      const rect = node.getBoundingClientRect();
      const shift = new DOMMatrixReadOnly(getComputedStyle(node).transform).m42;
      const top = rect.top - frame.top - shift;
      last.current.tops.set(id, top);
      last.current.order.push(id);
      if (!prev?.height || !rect.height || !frame.height) return;
      const was = prev.order.indexOf(id);
      if (was === index) return;
      const entering = was < 0;
      const from = prev.ranks.get(id);
      const to = ranks.get(id);
      const climbed = from > to;
      const dropped = to > from;
      const dy = entering ? frame.height - top : prev.tops.get(id) + (node.flipAnim ? shift : 0) - top;
      node.flipAnim?.cancel();
      node.flipAnim = node.animate(entering ? [
        { transform: `translateY(${dy}px) scale(.9)`, opacity: 0 },
        { transform: climbed ? 'scale(1.07)' : 'none', opacity: 1, offset: 0.55 },
        { transform: 'none', opacity: 1 },
      ] : climbed ? [
        { transform: `translateY(${dy}px) scale(1)` },
        { transform: `translateY(${dy * 0.45}px) scale(1.07)`, offset: 0.4 },
        { transform: 'none' },
      ] : [
        { transform: `translateY(${dy}px)` },
        { transform: 'none' },
      ], { duration: FLIP_MS, easing: climbed ? 'cubic-bezier(.3, 1.3, .5, 1)' : 'cubic-bezier(.4, 0, .2, 1)' });
      node.flipAnim.onfinish = () => { node.flipAnim = null; };
      clearTimeout(node.flipTimer);
      delete node.dataset.move;
      delete node.dataset.gain;
      if (!climbed && !dropped) return;
      void node.offsetWidth;
      node.dataset.move = climbed ? 'up' : 'down';
      if (climbed) node.dataset.gain = `▲${from - to}`;
      node.flipTimer = setTimeout(() => { delete node.dataset.move; delete node.dataset.gain; }, 1300);
    });
  });
}

// `detail(row)`: each row opens in place to show it, one row at a time. The
// closing row keeps its content until it has slid shut.
function Roster({ rows, myId, t, value, distance, detail }) {
  const [open, setOpen] = useState(null);
  const [closing, setClosing] = useState(null);
  useEffect(() => {
    if (closing == null) return;
    const timer = setTimeout(() => setClosing(null), ROW_SLIDE_MS);
    return () => clearTimeout(timer);
  }, [closing]);
  const toggle = (id) => {
    setClosing(open);
    setOpen(open === id ? null : id);
  };
  const list = useRef(null);
  useRankFlip(list, rows);
  return (
    <ol ref={list} className={`wg-quiz-roster${detail ? ' wg-quiz-roster--details' : ''}`} aria-label={t('quizPartyStandings')}>
      {rows.map((row) => {
        const cells = <>
          <span className="mf-num">{row.rank ?? ''}</span>
          <span className="wg-quiz-roster__name">{row.id === myId ? t('you') : row.username}</span>
          {distance && <span className="mf-num wg-quiz-review__distance">{distance(row)}</span>}
          <span className="mf-num">{value(row)}</span>
        </>;
        const mine = row.id === myId ? 'is-me' : '';
        if (!detail) return <li key={row.id} data-flip={row.id} className={mine || undefined} data-medal={MEDALS[row.rank] || undefined}>{cells}</li>;
        const isOpen = open === row.id;
        return (
          <li key={row.id} data-flip={row.id} className={`${mine}${isOpen ? ' is-open' : ''}`.trim() || undefined} data-medal={MEDALS[row.rank] || undefined}>
            <button type="button" className="wg-quiz-roster__row" aria-expanded={isOpen} onClick={() => toggle(row.id)}>
              {cells}
              <span className="wg-quiz-companions__chevron wg-quiz-roster__chevron" aria-hidden="true" />
            </button>
            <div className="wg-quiz-roster__more" inert={!isOpen || undefined}>
              <div>{(isOpen || closing === row.id) && detail(row)}</div>
            </div>
          </li>
        );
      })}
    </ol>
  );
}
const ROW_SLIDE_MS = 280;

// A race's targets by code: the country, or the board's unit (a state).
// Boards carry flags only where their file says so.
function useRaceUnits(mode, region, host, enabled) {
  const board = partyQuizOf(mode)?.pool === 'board';
  const [data, setData] = useState(null);
  useEffect(() => {
    if (!board || !enabled || data) return undefined;
    let active = true;
    loadCountryData(host.boardUrl(region)).then(loaded => { if (active) setData(loaded.data); }).catch(() => {});
    return () => { active = false; };
  }, [board, enabled, region]); // eslint-disable-line react-hooks/exhaustive-deps
  return (code) => {
    if (!board) return { name: host.countryName(code), flag: host.flagUrl(code, 40) };
    const unit = data?.features.find(f => f.properties.code === code)?.properties;
    return { name: unit?.names?.[host.lang?.slice(0, 2)] || unit?.name || code, flag: data?.flags ? host.flagUrl(code, 40) : null };
  };
}

function Ago({ at, timeOffset, t }) {
  const since = () => Math.max(0, Date.now() + timeOffset - at);
  const [ms, setMs] = useState(since);
  useEffect(() => {
    setMs(since());
    const timer = setInterval(() => setMs(since()), 1000);
    return () => clearInterval(timer);
  }, [at, timeOffset]); // eslint-disable-line react-hooks/exhaustive-deps
  return t('quizPartyAgo', { time: ms < 60_000 ? `${Math.floor(ms / 1000)}s` : fmtRaceTime(ms) });
}

const FOUND_FLAGS = 22;

// What an opened race row says about that player: for a finisher, their
// pace, how far behind 1st they were and (once the race is over) their
// fastest and slowest find; for anyone who did not finish, what they are
// looking for (or were, when time ran out), how long ago they last found
// one, and the targets they found, in order.
export function RaceRowDetail({ row, race, total, leader, unit, host, live, timeOffset }) {
  const { t, lang } = host;
  const secs = (ms) => `${(ms / 1000).toLocaleString(lang, { minimumFractionDigits: 1, maximumFractionDigits: 1 })}s`;
  const place = (code) => {
    const { name, flag } = unit(code);
    return (
      <span className="wg-quiz-race-target">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {flag && <img src={flag} alt="" />}
        <span>{name}</span>
      </span>
    );
  };
  const facts = [];
  if (row.elapsedMs != null) {
    facts.push([t('quizPartyPerFind'), secs(row.elapsedMs / total)]);
    if (leader && leader.id !== row.id) facts.push([t('quizPartyBehindFirst'), `+${timeGap(lang, row.elapsedMs - leader.elapsedMs)}`]);
    const splits = (row.findMs || []).map((ms, i) => ({ ms, code: race.order[i] })).filter(split => split.ms != null && split.code);
    if (splits.length > 1) {
      const fastest = splits.reduce((a, b) => (b.ms < a.ms ? b : a));
      const slowest = splits.reduce((a, b) => (b.ms > a.ms ? b : a));
      facts.push([t('quizPartyFastest'), <>{place(fastest.code)}<span className="mf-num">{secs(fastest.ms)}</span></>]);
      facts.push([t('quizPartySlowest'), <>{place(slowest.code)}<span className="mf-num">{secs(slowest.ms)}</span></>]);
    }
  } else {
    const next = race.order[row.count];
    if (next && !row.left) facts.push([t(live ? 'quizPartyLookingFor' : 'quizPartyStoppedAt'), place(next)]);
    if (live && !row.left && row.advancedAt != null) facts.push([t('quizPartyLastFind'), <span key="last-find" className="mf-num"><Ago at={row.advancedAt} {...{ timeOffset, t }} /></span>]);
    if (row.count && row.advancedAt != null) facts.push([t('quizPartyPerFind'), secs((row.advancedAt - race.startAt) / row.count)]);
  }
  const found = race.order.slice(0, row.count);
  const flags = found.map(code => ({ code, ...unit(code) })).filter(item => item.flag);
  const shown = flags.slice(-FOUND_FLAGS);
  return (
    <div className="wg-quiz-race-detail">
      {facts.length > 0 && (
        <dl>
          {facts.map(([label, text]) => <div key={label}><dt>{label}</dt><dd>{text}</dd></div>)}
        </dl>
      )}
      {row.elapsedMs == null && flags.length === found.length && found.length > 0 && (
        <div className="wg-quiz-race-found">
          <span>{t('quizPartyFound')}</span>
          <span className="wg-quiz-race-found__flags">
            {flags.length > shown.length && <small className="mf-num">+{flags.length - shown.length}</small>}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            {shown.map(item => <img key={item.code} src={item.flag} alt={item.name} title={item.name} />)}
          </span>
        </div>
      )}
      {!facts.length && !found.length && <p>{t(row.left ? 'quizPartyLeftEarly' : 'quizPartyNoneFound')}</p>}
    </div>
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

// `celebrate`: this player placed in the top three; the solo end's confetti
// bursts from the card once, timed from the end of the card's entrance (a
// busy phone can start that entrance late).
function PartyResults({ title, place, detail, note, rows, myId, t, value, rowDetail, onExit, onReview, celebrate }) {
  const head = <><h2>{title}</h2>{place && <p className="wg-quiz-party-results__place">{place}</p>}</>;
  const canvas = useRef(null);
  const [entered, setEntered] = useState(false);
  useEndConfetti(useConfetti(canvas), !!celebrate && entered);
  // A race finisher's card gains its buttons when the race ends: they slide open.
  const actions = !!(onReview || onExit);
  const lateActions = useRef(null);
  if (lateActions.current === null) lateActions.current = !actions;
  const late = lateActions.current;
  // The row opens to its own height (two lines when its buttons wrap).
  const openTo = useCallback(row => {
    if (!row || !late) return;
    row.style.animation = 'none';
    row.style.setProperty('--wg-actions-h', `${row.offsetHeight}px`);
    row.style.animation = '';
  }, [late]);
  return (
    <div className="mf-recapdock wg-quiz-party-results">
      <canvas ref={canvas} className="mf-confetti" aria-hidden />
      <section className="mf-plate mf-recap" data-blocks-map=""
        onAnimationEnd={e => { if (e.target === e.currentTarget) setEntered(true); }}>
        {note !== undefined ? <div className="wg-quiz-party-results__top">
          <div>{head}</div>{note && <p className="mf-num wg-quiz-party-results__note">{note}</p>}
        </div> : head}
        {detail && <p className={`wg-quiz-party-results__detail${late ? ' wg-quiz-party-results__late' : ''}`}>{detail}</p>}
        <Roster rows={rows} myId={myId} t={t} value={value} detail={rowDetail} />
        {actions && <div ref={openTo} className={`mf-recap__actions${late ? ' wg-quiz-party-results__late' : ''}`}>
          {onReview && <button type="button" className="mf-btn mf-btn--secondary wg-quiz-review-open" onClick={onReview}>{t('roundBreakdown')}</button>}
          {onExit && <button type="button" className="mf-btn mf-btn--primary" onClick={onExit}>{t('quizPartyBack')}</button>}
        </div>}
      </section>
    </div>
  );
}

function rankedScores(players) {
  return [...players].sort((a, b) => (b.score ?? 0) - (a.score ?? 0))
    .map((p, _, sorted) => ({ ...p, rank: sorted.findIndex(row => (row.score ?? 0) === (p.score ?? 0)) + 1 }));
}

export function PartyReview({ gameData, host, myId, index, select, close, value }) {
  const { t, lang } = host;
  const { round, players, location } = gameData.roundHistory[index];
  const answer = location ?? gameData.locations[round - 1];
  // On a wide screen the reveal camera reserves the side opposite the guess.
  const lng = players[myId]?.long;
  const right = !Number.isFinite(lng) || ((lng - answer.long) % 360 + 540) % 360 < 180;
  const name = host.capitalName?.(answer.country) || answer.text;
  const country = host.countryName(answer.country);
  const rows = rankedScores(Object.entries(players).map(([id, p]) => ({ ...p, id, score: p.points })));
  const distance = p => Number.isFinite(p.lat) && Number.isFinite(p.long)
    ? Math.round(haversineKm(p.lat, p.long, answer.lat, answer.long)).toLocaleString(lang) + ' km'
    : t('noGuess');
  return (
    <ReviewCard {...{ t, round, index, select, close, right }} total={gameData.roundHistory.length}
      flag={host.flagUrl(answer.country, 80)} title={name ? `${name}, ${country}` : country}>
      <Roster {...{ rows, myId, t, value, distance }} />
    </ReviewCard>
  );
}

function ReviewCard({ t, round, index, total, select, close, right, flag, title, children }) {
  const body = useRef(null);
  // Scroll only the standings to this player's row: scrollIntoView would also
  // scroll the whole quiz layer, globe included, while the card slides in.
  useLayoutEffect(() => {
    const row = body.current?.querySelector('.is-me');
    const list = row?.closest('.wg-quiz-roster');
    if (!list) return;
    const r = row.getBoundingClientRect();
    const l = list.getBoundingClientRect();
    if (r.top < l.top) list.scrollTop += r.top - l.top;
    else if (r.bottom > l.bottom) list.scrollTop += r.bottom - l.bottom;
  }, [round]);
  return (
    <div className="mf-recapdock wg-quiz-party-results wg-quiz-review" data-right={right || undefined}>
      <section className="mf-plate mf-recap" data-blocks-map="">
        <div className="mf-summary__step">
          <button type="button" className="mf-summary__arrow" aria-label={t('quizPreviousRound')} disabled={!index}
            onClick={() => select(index - 1)}>‹</button>
          <span className="mf-num" aria-live="polite">{t('round', { r: round, mr: total })}</span>
          <button type="button" className="mf-summary__arrow" aria-label={t('nextRound')} disabled={index === total - 1}
            onClick={() => select(index + 1)}>›</button>
        </div>
        <div key={round} ref={body} className="wg-quiz-review__round">
          <h2>
            {/* The same flag CDN is used inside the offline mobile page. */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            {flag && <img src={flag} alt="" />}
            {title}
          </h2>
          {children}
        </div>
        <div className="mf-recap__actions">
          <button type="button" className="mf-btn mf-btn--secondary" onClick={close}>{t('quizPartyStandings')}</button>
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

function PartyCompanions({ rows, myId, t, value, gameId, runId, onLayerChange, raceTotal, raceClock, raceClockLabel, scores, children }) {
  const dialog = useRef(null);
  const report = useRef(onLayerChange);
  useEffect(() => { report.current = onLayerChange; }, [onLayerChange]);
  useEffect(() => {
    const node = dialog.current;
    return () => { if (node?.open) report.current?.(false); };
  }, []);
  const me = rows.find((row) => row.id === myId);
  const ranked = scores || raceTotal;
  const active = raceTotal ? rows.filter(row => row.id === myId || (!row.left && !row.disconnected)) : rows;
  const leaders = active.slice(0, scores ? 3 : 5);
  if (me && !leaders.includes(me)) leaders.push(me);
  const companions = ranked ? leaders : [{
    id: 'players', username: t('quizPartyLockCount', { count: rows.filter(row => row.final).length, total: rows.length }),
  }];
  const standingsLabel = t('quizPartyStandings');
  const entries = useRef(null);
  useRankFlip(entries, rows);
  const variant = scores ? ' wg-quiz-companions--scores' : raceTotal ? ' wg-quiz-companions--race' : '';
  return (
    <div className={`wg-quiz-companions${variant}`} data-blocks-map="">
      <button
        type="button" className="mf-plate mf-num wg-quiz-race-standings__button"
        aria-haspopup="dialog"
        aria-label={ranked ? undefined : `${companions[0].username} · ${standingsLabel}`}
        onClick={() => {
          dialog.current.showModal();
          report.current?.(true);
          dialog.current.querySelector('.is-me')?.scrollIntoView({ block: 'nearest' });
        }}
      >
        {scores && (
          <span className="wg-quiz-scores-head">
            <span className="wg-quiz-scores-title">{t('leaderboard')}</span>
            <span className="wg-quiz-scores-rank"><small>{t('quizPartyPlace')}</small><Place rank={me?.rank} /></span>
            <span className="wg-quiz-companions__chevron" aria-hidden="true" />
          </span>
        )}
        {raceTotal && (
          <span className="wg-quiz-race-head">
            <span className="wg-quiz-race-title">{standingsLabel}</span>
            {me?.rank != null && (
              <span className="wg-quiz-race-compact"><small>{t('quizPartyPlace')}</small><Place rank={me.rank} /></span>
            )}
            <span className="wg-quiz-race-compact">
              <small>{t('quizPartyFound')}</small>
              {me?.count ?? 0} / {raceTotal}
            </span>
            <span className="mf-num"><small>{raceClockLabel}</small><span>{raceClock}</span></span>
            <span className="wg-quiz-companions__chevron" aria-hidden="true" />
          </span>
        )}
        {!ranked && <svg className="wg-quiz-companions__people" viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
          <path strokeLinecap="round" d="M3 20v-2a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4v2m3-6a4 4 0 0 1 3 4v2M17 4a4 4 0 0 1 0 8" />
          <circle cx="9" cy="8" r="4" />
        </svg>}
        <span ref={entries} className="wg-quiz-companions__entries">
          {companions.map(row => (
            <span key={row.id} data-flip={row.id} className={`wg-quiz-companions__entry${row.id === myId ? ' is-me' : ''}`}>
              {row.rank != null && <span className="wg-quiz-companions__rank">#{row.rank}</span>}
              <span className="wg-quiz-companions__name">{scores && row.id === myId ? t('you') : row.username}</span>
              {raceTotal && row.id === myId && <small>{t('you')}</small>}
              {raceTotal && <CompanionProgress count={row.count} showDelta>{row.count} / {raceTotal}</CompanionProgress>}
              {scores && <span className="mf-num wg-quiz-companions__progress">{value(row)}</span>}
            </span>
          ))}
        </span>
        {!ranked && <span className="wg-quiz-companions__chevron" aria-hidden="true" />}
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

function RaceHud({ gameData, raceExit, myId, timeOffset, total, host, onExit, onLayerChange, onReview }) {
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
  const times = rows.map(row => row.elapsedMs);
  const finish = (ms) => <span title={standingTimeTitle(host.lang, ms, times)}>{standingTime(ms)}</span>;
  const value = (row) => row.elapsedMs != null ? finish(row.elapsedMs) : row.left ? t('quizPartyLeftEarly') : `${row.count} / ${total}`;
  // End cards (including a finisher's card while others race) say "N found", never "N / total".
  const endValue = (row) => row.elapsedMs != null ? finish(row.elapsedMs)
    : row.left ? t('quizPartyLeftEarly') : t('quizPartyFoundCount', { count: row.count });
  // Once this player is done, every row opens to show how that player is
  // getting on. Never while racing: it would show the targets ahead.
  const opens = state === 'end' || me?.elapsedMs != null;
  const unit = useRaceUnits(gameData.mode, gameData.region, host, opens);
  const rowDetail = opens ? (row) => <RaceRowDetail {...{ row, race, total, unit, host, timeOffset }}
    leader={first} live={state === 'guess'} /> : undefined;
  const [showClosing, setShowClosing] = useState(false);
  useEffect(() => {
    if (!closing || state === 'end') return undefined;
    const remaining = closingAt + 3000 - (Date.now() + timeOffset);
    if (remaining <= 0) return undefined;
    setShowClosing(true);
    const timer = setTimeout(() => setShowClosing(false), remaining);
    return () => clearTimeout(timer);
  }, [closing, closingAt, state, timeOffset]);

  // A finisher's place is final, so their confetti comes as they finish. Never in History.
  const celebrate = !gameData.history && !me?.left && me?.rank <= 3 && (state === 'end' || me.elapsedMs != null);
  if (state === 'end' && !raceExit) {
    // A leaver who finished keeps their place; one who did not has none.
    const ranked = rows.filter(row => !row.left || row.elapsedMs != null);
    const { place, detail } = outcome(host, ranked, myId, (a, b) => timeGap(host.lang, b.elapsedMs - a.elapsedMs), (row) => {
      if (row.elapsedMs != null) return null;
      if (first || row.rank !== 1) return t('quizPartyToGo', { count: total - row.count });
      return row.count ? t('quizPartyMostFound') : t('quizPartyTimesUp');
    }, () => t('quizPartyYouWon'));
    // The same tree as the finished card below, so that card becomes the results without re-entering.
    return <><PartyResults title={quizRunTitle(host, gameData.mode, gameData.region, gameData.islands)} value={endValue}
      {...{ place, detail, rows, myId, t, onExit, onReview, rowDetail, celebrate }} /></>;
  }

  if (state === 'getready') {
    return <Countdown deadline={race.startAt} {...{ timeOffset, t }} />;
  }

  // A finisher's place is final. Until the race ends they watch everyone's
  // progress in the end card's place, which then turns into the results.
  if (me?.elapsedMs != null) {
    return (
      <>
        <PartyResults title={quizRunTitle(host, gameData.mode, gameData.region, gameData.islands)}
          place={ordinal(host, me.rank)}
          note={closing ? timeLeft : null} value={endValue} {...{ rows, myId, t, rowDetail, celebrate }} />
        {showClosing && closer && <div className="wg-quiz-closing mf-plate" role="status">{t('quizPartyFinished', { name: closer.username })} · {timeLeft}</div>}
      </>
    );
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

function useReview({ gameId, runId }, reviewBackRef, onLayerChange) {
  const [review, setReview] = useState({ index: null, visit: 0 });
  const select = index => setReview(prev => ({ index, visit: prev.visit + 1 }));
  const close = useCallback(() => setReview(prev => ({ ...prev, index: null })), []);
  const reviewing = review.index != null;
  useLayoutEffect(() => {
    if (!reviewing) return;
    if (reviewBackRef) reviewBackRef.current = { gameId, runId, close };
    onLayerChange?.(true);
    return () => {
      if (reviewBackRef) reviewBackRef.current = null;
      onLayerChange?.(false);
    };
  }, [reviewing, reviewBackRef, onLayerChange, gameId, runId, close]);
  return { review, select, close };
}

// Older races have standings but no sequence. Never generate a replacement
// board: the same count would highlight a different set of countries.
// A saved race's board: the country file, or the board's own. False when it
// failed to load; `reload` tries again.
function useSavedBoard(mode, region, host) {
  const board = partyQuizOf(mode).pool === 'board';
  const url = board ? host.boardUrl(region) : host.countriesUrl;
  const [countries, setCountries] = useState(null);
  const [attempt, retry] = useState(0);
  useEffect(() => {
    let active = true;
    loadCountryData(url).then(data => { if (active) setCountries(data); })
      .catch(() => { if (active) setCountries(false); });
    return () => { active = false; };
  }, [url, attempt]);
  const reload = () => { setCountries(null); retry(n => n + 1); };
  return { board, url, countries, reload };
}

const TIER_OF_LETTER = { f: 'first', w: 'few', m: 'missed' };

// A solo race from history: the globe coloured by how each place went, the
// time and the results card's Review list. A row flies the globe to its place.
function SavedSoloRace({ gameData, host }) {
  const { mode, region, islands, race } = gameData;
  const { order, standings: [me] } = race;
  const { t, lang, flagUrl } = host;
  const { board, url, countries, reload } = useSavedBoard(mode, region, host);
  const data = countries?.data;
  const [focus, setFocus] = useState(null);
  const tiers = order.map((_, i) => TIER_OF_LETTER[me.tiers[i]]);
  const painted = order.map((code, i) => ({ code, tier: tiers[i] }));
  const unitOf = code => board ? data?.features.find(f => f.properties.code === code)?.properties : QUIZ_COUNTRY_BY_CODE[code];
  const nameOf = code => {
    const unit = board && unitOf(code);
    return board ? unit?.names?.[lang.slice(0, 2)] || unit?.name || code : host.countryName(code);
  };
  const rows = () => order.map((code, i) => ({
    code, tier: tiers[i], name: nameOf(code), time: raceSecs(me.findMs[i]),
    flag: (!board || data?.flags) ? flagUrl(code, 40) : null,
  }));
  const onFocus = code => {
    const unit = unitOf(code);
    const bounds = countries.bounds(code);
    setFocus({ key: `${code}:${Date.now()}`, bounds, ...(!bounds && unit && { lat: unit.lat, lng: unit.long }) });
  };
  return (
    <div className="wg-quiz-stage wg-quiz-party-stage">
      <div className="mf-quiz mf-quiz--map mf-quiz--find mf-quiz--race">
        {countries && <QuizGlobe countriesUrl={url} {...{ countries, flagUrl, region, focus, painted }}
          frame={data.frame} discKm={data.discKm} homeFill={0.48} interactive={false} overview="history" overviewFit />}
        {countries === false && <button type="button" className="mf-btn mf-banner" onClick={reload}>{t('retry')}</button>}
        {/* At its full size before the globe frames itself in the room above it. */}
        {countries !== null && <div className="mf-recapdock">
          <div className="mf-plate mf-recap">
            <div className="quizResult">
              <h2>{quizRunTitle(host, mode, region, islands)}</h2>
              <div className="quizResultScore">{finishTime(me.elapsedMs)}</div>
              {order.length ? countries && <QuizReview open instant keyed time {...{ t, lang, rows, onFocus }} />
                : <p>{t('quizRaceTierFirst')} {me.first} / {me.count}</p>}
            </div>
          </div>
        </div>}
      </div>
    </div>
  );
}

function SavedRace({ gameData, host, myId, reviewBackRef, onLayerChange }) {
  const { mode, region, race, rounds } = gameData;
  const { order, standings: rows } = race;
  const { t, lang, flagUrl } = host;
  const { board, url, countries, reload } = useSavedBoard(mode, region, host);
  const { review: { index }, select, close } = useReview(gameData, reviewBackRef, onLayerChange);
  const code = order[index];
  const data = countries?.data;
  const unit = board ? data?.features.find(f => f.properties.code === code)?.properties : QUIZ_COUNTRY_BY_CODE[code];
  const count = rows.find(row => row.id === myId)?.count ?? 0;
  const foundTime = row => {
    if (row.count <= index) return '–';
    const ms = row.findMs?.[index];
    if (ms == null) return t('quizPartyFound');
    const secs = (ms / 1000).toLocaleString(lang, { maximumFractionDigits: 2 });
    return t('quizPartyFoundIn', { secs });
  };
  const painted = order.map((code, i) => ({ code, tier: i < count ? 'first' : 'missed' }));
  const bounds = code && countries && countries.bounds(code);
  const focus = code && { key: code, bounds, ...(!bounds && unit && { lat: unit.lat, lng: unit.long }) };
  return (
    <div className="wg-quiz-stage wg-quiz-party-stage">
      <div className="mf-quiz mf-quiz--map mf-quiz--find mf-quiz--race">
        {countries && <QuizGlobe countriesUrl={url} {...{ countries, flagUrl, region, focus }}
          frame={data.frame} discKm={data.discKm} homeFill={0.48} interactive={false}
          painted={code ? [painted[index]] : painted} overview={code ? null : 'history'} overviewFit={!board} />}
        {countries === false && <button type="button" className="mf-btn mf-banner" onClick={reload}>{t('retry')}</button>}
        {code ? (
          <ReviewCard {...{ t, index, select, close }} round={index + 1} total={rounds}
            title={board ? unit?.names?.[lang.slice(0, 2)] || unit?.name || code : host.countryName(code)}
            flag={(!board || data?.flags) && flagUrl(code, 80)}>
            <Roster {...{ rows, myId, t }} value={foundTime} />
          </ReviewCard>
        ) : (
          <RaceHud {...{ gameData, myId, host }} total={rounds} timeOffset={0}
            onReview={countries && order.length ? () => select(0) : undefined} />
        )}
      </div>
    </div>
  );
}

// After a drop, how long the resent race picks keep their finds on screen
// before the server's own count decides again.
const RESEND_CONFIRM_MS = 3000;

// `leaving`: the party is going back to its lobby; the stage fades out.
export default function PartyQuizRenderer({ gameData, myId, timeOffset = 0, blocked = false, leaving = false, host, send, onExit, reviewBackRef, onLayerChange }) {
  const spec = partyQuizOf(gameData?.mode);
  const { gameId, runId, mode, region, race, state, curRound } = gameData ?? {};
  const key = `${gameId}:${runId}`;
  // Keep the race prompt and live ranks just for their exit. A reconnect
  // directly into results has no live controls to fade away.
  const [playingRace, setPlayingRace] = useState(null);
  const racePlaying = spec?.race && state === 'guess';
  const raceExit = state === 'end' && playingRace === key;
  useEffect(() => {
    if (racePlaying) setPlayingRace(key);
    if (!raceExit) return;
    const timer = setTimeout(() => setPlayingRace(null), 220);
    return () => clearTimeout(timer);
  }, [key, racePlaying, raceExit]);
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
    if (gameData.history) return gameData.solo ? <SavedSoloRace key={key} {...{ gameData, host }} />
      : <SavedRace key={key} {...{ gameData, host, myId, reviewBackRef, onLayerChange }} />;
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
      playing: state === 'guess' || raceExit,
      ended: state === 'end',
      blocked: blocked || raceExit,
      canPick,
      sendPick: (index, choice) => {
        if (!canPick() || race.order[index] !== choice || !sendGame({ type: 'racePick', index, choice })) return false;
        unsent.current.picks.push({ index, choice });
        return true;
      },
      renderStatus: () => <RaceHud {...{ gameData, raceExit, myId, timeOffset, total, host, onExit, onLayerChange }} />,
    };
    return (
      <div className="wg-quiz-stage wg-quiz-party-stage" data-race-exit={raceExit || undefined}
        data-leaving={leaving || undefined} inert={leaving || raceExit}>
        <QuizRace {...host} key={key} {...{ mode, region }} islands={gameData.islands} party={controller} />
      </div>
    );
  }

  const sendScored = (msg) => {
    if (!sendGame(msg)) return false;
    if (msg.type === 'place') unsent.current.place = { ...msg, round: curRound };
    return true;
  };
  return <ScoredParty key={key} {...{ gameData, myId, timeOffset, blocked, leaving, host, onExit, reviewBackRef, onLayerChange }}
    sendGame={sendScored} place={unsent.current.place} />;
}

function ScoredParty({ gameData: live, myId, timeOffset, blocked, leaving, host, sendGame, place, onExit, reviewBackRef, onLayerChange }) {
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
  const rows = rankedScores(source || []);
  const value = (p) => (p.score ?? 0).toLocaleString(host.lang);
  // Live totals count up with each gain; the final standings count up from zero.
  const liveValue = (p) => <Score n={p.score ?? 0} increment />;
  const endValue = (p) => <Score n={p.score ?? 0} from={0} duration={1400} />;
  const renderChip = host.renderChip && ((chip) => {
    if (mode !== 'capitals' || (state === 'getready' && gameData.curRound === 1)) {
      return host.renderChip({ ...chip, holdClock: true });
    }
    // The kit holds the solo score until the camera lands. In a party the
    // total and the player's row should update together during the flight.
    const points = rows.find(row => row.id === myId)?.score ?? chip.points;
    return (
      <div className="wg-quiz-capitals-hud" data-blocks-map="">
        {host.renderChip({ ...chip, points, holdClock: true })}
        <PartyCompanions {...{ rows, myId, t, gameId, runId, onLayerChange }} value={liveValue} scores />
      </div>
    );
  });

  // The kit plays each gameId/runId/round reveal once. Give each visit its
  // own local playback id, so Previous can replay a round on the same globe.
  // The actual room, run, final scores and socket never change.
  const { review, select, close } = useReview(gameData, reviewBackRef, onLayerChange);
  const selected = state === 'end' && review.index != null && gameData.roundHistory?.[review.index];
  const reviewing = !!selected;
  const mp = {
    state: selected ? {
      ...gameData, gameId: `${gameId}:review:${review.visit}`, curRound: selected.round, roundPoints: null,
    } : gameData,
    myId,
    timeOffset,
    blocked,
    send: sendGame,
    renderPlayers: () => <Roster {...{ rows, myId, t }} value={liveValue} />,
    renderLivePlayers: () => (
      <PartyCompanions {...{ rows, myId, t, gameId, runId, onLayerChange }} value={p => p.final ? t('quizPartyLocked') : t('waiting')}>
        {canEndQuizRound(gameData, Date.now() + timeOffset) && (
          <EndRoundButton key={gameData.curRound} {...{ gameData, timeOffset, blocked, t }} send={sendGame} />
        )}
      </PartyCompanions>
    ),
    renderBanner: () => <Countdown deadline={gameData.nextEvtTime} {...{ timeOffset, t }} />,
    renderEnd: () => selected ? (
      <PartyReview {...{ gameData, host, myId, select, close, value }} index={review.index} />
    ) : (
      <PartyResults title={quizRunTitle(host, mode, region, gameData.islands)} {...{ rows, myId, t, onExit }} value={endValue}
        celebrate={!gameData.history && rows.find(row => row.id === myId)?.rank <= 3}
        {...outcome(host, rows, myId, (a, b) => t('quizPartyPoints', { points: value({ score: (a.score ?? 0) - (b.score ?? 0) }) }),
          () => null, (me) => t('quizPartyPoints', { points: value(me) }))}
        onReview={gameData.roundHistory?.length ? () => select(0) : undefined} />
    ),
  };
  return (
    <div className="wg-quiz-stage wg-quiz-party-stage" data-prompt-exit={exiting || undefined} data-facts-exit={factsExit || undefined}
      data-ended={state === 'end' || undefined} data-leaving={leaving || undefined} inert={exiting || leaving}>
      <QuizGame {...host} {...{ mode, region, mp, renderChip }} volume={reviewing ? 0 : host.volume} />
    </div>
  );
}
