import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { FiArrowLeft, FiChevronDown, FiGlobe, FiX } from 'react-icons/fi';
import Head from 'next/head';
import { useSession } from '@/components/auth/auth';
import { useTranslation } from '@/components/useTranslations'
import config from '@/clientConfig';
import styles from '@/styles/Leaderboard.module.css';
import { navigate } from '@/lib/basePath';
import CountryFlag from '@/components/utils/countryFlag';
import { NO_PROFILE_LINKS } from '@/components/utils/externalLinks';
import { cachedNameGlowProps } from '@/components/utils/usernameWithFlag';
import nameFromCode from '@/components/utils/nameFromCode';
import { VALID_COUNTRY_CODES } from '@/serverUtils/timezoneToCountry';

/**
 * A leaderboard name, wearing its owner's equipped glow.
 *
 * ANIMATED (Aug 11, "animated nametag not working in places like leaderboard"
 * — this page was the one the owner was literally looking at). It ran static
 * on a hundred-repaints-a-frame argument that priced a hundred ANIMATED-GLOW
 * OWNERS on one screen; the real bill is the handful of rows whose player
 * equipped an animated sku, and offscreen rows do not paint. Same flip as the Hall of
 * Fame, the daily modal, chat, friends and history — the community-maps tile
 * wall is the one list that stays static (see usernameWithFlag.js).
 *
 * The props come from the shared cache, so a hundred rows share at most nine
 * objects instead of minting a hundred style literals per render.
 */
function GlowName({ name, glow }) {
  const props = cachedNameGlowProps(glow);
  if (!props) return name;
  return <span className={props.className} style={props.style}>{name}</span>;
}

/**
 * Translate with an English default.
 *
 * useTranslations' `t()` falls back to `en[key] || key`, so a key that has not
 * landed in public/locales yet RENDERS ITS OWN KEY NAME on the page. These two
 * strings ship in the same release as the 14-day window and the locale files are
 * owned elsewhere, so they carry their English inline until the keys land — at
 * which point every language starts working with no change here.
 *
 * Mirrors mobile's `t(key, vars, fallback)` third argument (src/shared/locale.ts).
 */
const withFallback = (text, key, fallback, vars) => {
  const translated = text(key, vars);
  if (translated !== key) return translated;
  if (!vars) return fallback;
  return Object.keys(vars).reduce((s, v) => s.replace(`{{${v}}}`, vars[v]), fallback);
};

// Matches the .activityNote[data-closing] animation length (the flag dialog).
const ACTIVITY_CLOSE_MS = 160;

// "1 win" / "12 wins" and "1 loss" / "3 losses".
const winsLabel = (text, n) => (n === 1
  ? withFallback(text, 'leaderboardWin', 'win')
  : withFallback(text, 'leaderboardWins', 'wins'));
const lossesLabel = (text, n) => (n === 1
  ? withFallback(text, 'leaderboardLoss', '{{count}} loss', { count: n })
  : withFallback(text, 'leaderboardLosses', '{{count}} losses', { count: n }));

// Answers are reused this long when a tab is picked again, the server's own
// cache length, so going back to a board shows it at once.
const RESPONSE_REUSE_MS = 60000;

// The Your Rank card's place among the rows that slide when inactive players are shown or hidden.
const MY_RANK_ROW = ':me';

/** A player's name and flag, linking to their profile where the build allows. */
function PlayerName({ user }) {
  const content = <>
    <GlowName name={user.username} glow={user.nameGlow} />
    {user.countryCode && <CountryFlag countryCode={user.countryCode} style={{ fontSize: '0.9em' }} />}
  </>;
  // GameDistribution links here from its footer, and forbids the game opening
  // tabs: plain text there instead of a dead-end profile link. Poki has no
  // /user route at all.
  if (NO_PROFILE_LINKS) {
    return <span className={styles.username} style={{ color: 'inherit', display: 'flex', alignItems: 'center', gap: '6px' }}>{content}</span>;
  }
  return (
    <a
      href={`${navigate('/user')}?u=${encodeURIComponent(user.username)}`}
      target="_blank"
      rel="noopener noreferrer"
      className={styles.username}
      style={{ textDecoration: 'none', color: 'inherit', display: 'flex', alignItems: 'center', gap: '6px' }}
      onClick={(e) => e.stopPropagation()}
    >
      {content}
    </a>
  );
}

/** Searchable list of flags; picking one (or All countries) filters the board. */
function CountryDialog({ dialogRef, current, myCountry, lang, text, onPick, onClose }) {
  const [query, setQuery] = useState('');
  const codes = useMemo(() => {
    const named = VALID_COUNTRY_CODES.map(code => ({ code, name: nameFromCode(code, lang) || code }))
      .sort((x, y) => x.name.localeCompare(y.name, lang));
    const mine = named.findIndex(c => c.code === myCountry);
    if (mine > 0) named.unshift(...named.splice(mine, 1));
    return named;
  }, [lang, myCountry]);
  const q = query.trim().toLowerCase();
  const shown = q ? codes.filter(c => c.name.toLowerCase().includes(q) || c.code.toLowerCase() === q) : codes;

  return (
    <dialog
      ref={dialogRef}
      className={`${styles.activityNote} ${styles.countryDialog}`}
      aria-label={withFallback(text, 'leaderboardCountryFilter', 'Filter by flag')}
      onCancel={event => { event.preventDefault(); onClose(); }}
      onClick={event => { if (event.target === event.currentTarget) onClose(); }}
      onClose={() => setQuery('')}
    >
      <div className={styles.countryHead}>
        <h2>{withFallback(text, 'leaderboardCountryFilter', 'Filter by flag')}</h2>
        <button type="button" className={styles.activityClose} aria-label={text('close')} onClick={onClose}>
          <FiX size={22} aria-hidden />
        </button>
      </div>
      <input
        type="search"
        className={styles.countrySearch}
        placeholder={text('searchCountry')}
        value={query}
        onChange={event => setQuery(event.target.value)}
      />
      <div className={styles.countryList}>
        {!q && (
          <button type="button" className={`${styles.countryOption} ${!current ? styles.countryOptionOn : ''}`} onClick={() => onPick(null)}>
            <FiGlobe size={17} aria-hidden className={styles.countryGlobe} />
            {withFallback(text, 'leaderboardAllCountries', 'All countries')}
          </button>
        )}
        {shown.map(({ code, name }) => (
          <button key={code} type="button" className={`${styles.countryOption} ${current === code ? styles.countryOptionOn : ''}`} onClick={() => onPick(code)}>
            <CountryFlag countryCode={code} marginRight="0" />
            {name}
          </button>
        ))}
      </div>
    </dialog>
  );
}

const Leaderboard = ({ }) => {
  const { t: text, lang } = useTranslation("common");

  // Which tabs are SELECTED (drives the buttons + what to fetch).
  // mode: 'elo' (ranked 1v1), 'elo2v2' (ranked 2v2) or 'xp'.
  // board2v2: under 2v2, 'duos' (pairs by wins together) or 'players' (2v2 Elo).
  // country: a flag code, or null for everyone.
  const [view, setView] = useState({ pastDay: false, mode: 'elo', showInactive: false, board2v2: 'duos', country: null });
  // What is SHOWN. The response is stamped with the view it was fetched for
  // (forPastDay/forElo) and the list renders from the stamp, never from the
  // live toggles — so data can never paint under another tab's labels or
  // +/- formatting, no matter how requests race on slow connections.
  const [result, setResult] = useState({ status: 'loading', data: null, forPastDay: false, forElo: true, forMode: 'elo', forInactive: false, forCountry: null });
  const [inCrazyGames, setInCrazyGames] = useState(false);
  const { data: session, status } = useSession();
  const responses = useRef(new Map());

  const boardMode = (v) => (v.mode === 'elo2v2' && v.board2v2 === 'duos' ? 'duos' : v.mode);
  const queryFor = (v) => new URLSearchParams(Object.entries({
    username: session ? session.token.username : undefined,
    pastDay: v.pastDay ? true : undefined,
    mode: boardMode(v),
    // Only meaningful on the all-time ranked boards; harmless elsewhere.
    includeInactive: v.showInactive && v.mode !== 'xp' && !v.pastDay ? true : undefined,
    country: v.country || undefined,
  }).filter(([, value]) => value !== undefined)).toString();
  const stamped = (data, v) => ({ status: 'ready', data, forPastDay: v.pastDay, forElo: v.mode !== 'xp', forMode: boardMode(v), forInactive: v.showInactive, forCountry: v.country });
  const reusable = (query) => {
    const hit = responses.current.get(query);
    return hit && Date.now() - hit.at < RESPONSE_REUSE_MS ? hit.data : null;
  };

  // Flip the view and the spinner IN THE SAME COMMIT. The old flow set
  // loading from the fetch effect (after paint), which let one frame of the
  // previous tab's data render under the new tab's formatting — the
  // "flash of + before loading" bug.
  const switchView = (patch) => {
    const next = { ...view, ...patch };
    if (Object.keys(next).every(key => next[key] === view[key])) return;
    if (next.showInactive !== view.showInactive) rowsBefore.current = snapshotRows(next);
    setView(next);
    const reused = reusable(queryFor(next));
    setResult(r => (reused ? stamped(reused, next) : { ...r, status: 'loading' }));
  };

  // Format score with +/- prefix for daily leaderboards
  const formatScore = (value, isDailyLeaderboard) => {
    if (!isDailyLeaderboard) {
      return value?.toFixed(0);
    }
    const numValue = Number(value);
    if (numValue > 0) {
      return `+${numValue.toFixed(0)}`;
    }
    return numValue.toFixed(0); // Negative numbers already have - sign
  };

  useEffect(() => {
    // A direct load or refresh skips home, which is what sets cConfig; without
    // it the session never resolves and the rank cards never show. The state
    // change below re-renders, so useSession tries again with it set.
    if (!window.cConfig) window.cConfig = config();
    const inCrazyGames = window.location.search.includes("crazygames");
    setInCrazyGames(inCrazyGames);
  }, []);

  useEffect(() => {
    const configData = config();
    // Abort the in-flight request whenever the tabs change (or on unmount):
    // cleanup runs before the next effect, so at most one request can ever
    // write to state.
    const controller = new AbortController();
    const queryParams = queryFor(view);
    const fetchData = async () => {
      const reused = reusable(queryParams);
      if (reused) {
        setResult(stamped(reused, view));
        return;
      }
      setResult(r => ({ ...r, status: 'loading' }));
      try {
        const response = await fetch(configData.apiUrl + `/api/leaderboard?${queryParams}`, { signal: controller.signal });
        if (!response.ok) throw new Error(`leaderboard HTTP ${response.status}`);
        const data = await response.json();
        const at = Date.now();
        for (const [query, entry] of responses.current) {
          if (at - entry.at >= RESPONSE_REUSE_MS) responses.current.delete(query);
        }
        responses.current.set(queryParams, { data, at });
        // Stamp the payload with the view it answers — the render reads these,
        // not the live toggles.
        setResult(stamped(data, view));
      } catch (error) {
        // Superseded request: the newer effect owns the UI — touch nothing.
        if (error.name === 'AbortError') return;
        setResult(r => ({ ...r, status: 'error' }));
        console.error('Error fetching leaderboard data:', error);
      }
    };

    fetchData();
    return () => controller.abort();
  }, [session, view.pastDay, view.mode, view.showInactive, view.board2v2, view.country]);

  const loading = result.status === 'loading';
  const error = result.status === 'error';
  const leaderboardData = result.data;
  // Showing or hiding inactive players keeps the board on screen (dimmed)
  // while the other list loads, so its rows can glide to their new places.
  const refreshing = loading && !!result.data && result.forInactive !== view.showInactive
    && result.forMode === boardMode(view) && result.forPastDay === view.pastDay && result.forCountry === view.country;

  const boardRef = useRef(null);
  const rowsBefore = useRef(null);
  // A board that opens plays its row-by-row entrance once; rows a show/hide
  // inactive switch adds later get only their own fade.
  const boardKey = queryFor({ ...view, showInactive: false });
  const boardShown = (!loading || refreshing) && !error;
  const revealedBoard = useRef(null);
  const [revealing, setRevealing] = useState(null);
  useLayoutEffect(() => {
    if (!boardShown || revealedBoard.current === boardKey) return undefined;
    revealedBoard.current = boardKey;
    setRevealing(boardKey);
    const id = setTimeout(() => setRevealing(null), 1800);
    return () => clearTimeout(id);
  }, [boardShown, boardKey]);
  const lastStatus = useRef(result.status);
  const boardOf = (mode, pastDay, country) => `${mode}|${pastDay}|${country}`;
  // Where each row (and the Your Rank card) sits in the board just before the
  // switch, measured mid-slide if one is still running, plus a copy of the card in
  // case the other list has no card to show.
  const snapshotRows = (next) => {
    const board = boardRef.current;
    if (!board) return null;
    const rows = [...board.querySelectorAll('[data-row]')];
    const card = rows.find(row => row.dataset.row === MY_RANK_ROW);
    const origin = board.getBoundingClientRect().top;
    return {
      board: boardOf(boardMode(next), next.pastDay, next.country),
      tops: new Map(rows.map(row => [row.dataset.row, row.getBoundingClientRect().top - origin])),
      card: card && { node: card.cloneNode(true), top: card.offsetTop, left: card.offsetLeft, width: card.offsetWidth },
    };
  };
  // After the switch, rows that stayed slide from their old place to their
  // new one, players who just joined fade in, and a Your Rank card that has
  // nothing to show on this list fades out where it was while the rows close
  // the gap. Rows outside the window are left alone.
  useLayoutEffect(() => {
    const wasLoading = lastStatus.current === 'loading';
    lastStatus.current = result.status;
    const before = rowsBefore.current;
    const board = boardRef.current;
    if (!before || result.status === 'loading') return;
    rowsBefore.current = null;
    // A failed load, or another tab picked before the list arrived.
    if (result.status !== 'ready' || !board || before.board !== boardOf(result.forMode, result.forPastDay, result.forCountry)) return;
    const rows = [...board.querySelectorAll('[data-row]')];
    rows.forEach(row => row.getAnimations().forEach(a => {
      if (!(a instanceof CSSAnimation) && !(a instanceof CSSTransition)) a.cancel();
    }));
    const box = board.getBoundingClientRect();
    // Rows within 120px of the window, in board coordinates.
    const visible = y => y > -box.top - 120 && y < window.innerHeight - box.top + 120;
    const ease = 'cubic-bezier(0.22, 1, 0.36, 1)';
    rows.forEach(row => {
      const now = row.getBoundingClientRect().top - box.top;
      const was = before.tops.get(row.dataset.row);
      if (was === undefined) {
        if (visible(now)) row.animate(
          [{ opacity: 0, transform: 'translateX(-14px)' }, { opacity: 1, transform: 'none' }],
          { duration: 380, delay: 160, easing: ease, fill: 'backwards' }
        );
      } else if (was !== now && (visible(was) || visible(now))) {
        row.animate([{ transform: `translateY(${was - now}px)` }, { transform: 'none' }], { duration: 480, easing: ease });
      }
    });
    if (before.card && !rows.some(row => row.dataset.row === MY_RANK_ROW)) {
      const ghost = before.card.node;
      Object.assign(ghost.style, {
        position: 'absolute', top: `${before.card.top}px`, left: `${before.card.left}px`,
        width: `${before.card.width}px`, margin: '0', zIndex: '1', pointerEvents: 'none', animation: 'none',
      });
      ghost.removeAttribute('data-row');
      board.appendChild(ghost);
      ghost.animate(
        [{ opacity: wasLoading ? 0.45 : 1, transform: 'none' }, { opacity: 0, transform: 'scale(0.97)' }],
        { duration: 260, easing: 'ease-in', fill: 'forwards' }
      ).onfinish = () => ghost.remove();
    }
  }, [result]);

  const countryDialog = useRef(null);
  const team = view.mode === 'elo2v2';
  // A two-way switch: [label, selected, what picking it changes] for each side.
  const boardSwitch = (options, className = '') => (
    <div className={`${styles.boardControls} ${className}`} style={{ '--index': options.findIndex(([, on]) => on) }}>
      {options.map(([label, on, patch]) => (
        <button key={label} type="button" aria-pressed={on} onClick={() => switchView(patch)}>
          <span>{label}</span>
        </button>
      ))}
    </div>
  );
  const countryLabel = view.country ? nameFromCode(view.country, lang) : withFallback(text, 'leaderboardAllCountries', 'All countries');
  const exitToGame = () => window.location.replace(navigate('/') + (inCrazyGames ? '?crazygames=true' : ''));
  // The activity window is in force on this board (the server only sends the
  // field then). Duos and past-day boards have no window.
  const activityDays = result.forMode !== 'duos' && leaderboardData?.activityWindowDays > 0
    ? leaderboardData.activityWindowDays : 0;
  const boardHeading = result.forMode === 'duos'
    ? (result.forPastDay ? withFallback(text, 'leaderboardTopDuosDay', 'Top duos (24h)') : withFallback(text, 'leaderboardTopDuos', 'Top duos'))
    : result.forMode === 'elo2v2' && !result.forPastDay ? withFallback(text, 'leaderboardTop2v2Players', 'Top 2v2 players')
    : result.forMode === 'xp'
      ? (result.forPastDay ? withFallback(text, 'leaderboardTopXpDay', 'Most XP (24h)') : withFallback(text, 'leaderboardTopXp', 'Most XP'))
      : (result.forPastDay ? withFallback(text, 'leaderboardTopClimbersDay', 'Top climbers (24h)') : withFallback(text, 'leaderboardTopRanked', 'Top ranked players'));
  const tierClass = rank => (rank <= 3 ? `${styles.topThree} ${styles[`tier${rank}`]}` : '');
  // Rows below the first screen all arrive with the last visible one.
  const rowDelay = index => ({ '--row': Math.min(index, 16) });

  // <dialog>.close() is instant, so play the exit animation first.
  const closeDialog = (dialog, then) => {
    if (!dialog?.open || dialog.dataset.closing) return;
    dialog.dataset.closing = '';
    setTimeout(() => {
      delete dialog.dataset.closing;
      dialog.close();
      then?.();
    }, ACTIVITY_CLOSE_MS);
  };

  return (
    <div className={styles.container}>
      <Head>
        <title>{text("leaderboard")}</title>
        <meta charSet="UTF-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1.0" />
        {/* Removed <script src="https://unpkg.com/@phosphor/icons"> — a
            render-blocking third-party request for an icon font this page
            never used (it renders CSS medals and CountryFlag instead). */}
        <style>
          {`
          body {
          overflow-y: auto !important;
          }
          /* Reserve the scrollbar's lane permanently. Without this, the
             loading spinner (short page) drops the scrollbar, the viewport
             widens ~17px, and the fixed cover background re-centers — a
             visible flicker on every tab switch on classic-scrollbar
             platforms (Windows). Overlay-scrollbar platforms are unaffected
             either way. */
          html {
          scrollbar-gutter: stable;
          }
          `}
        </style>
      </Head>

      <main className={styles.main}>
        <div className={styles.branding}>
          <div className={styles.titleRow}>
            <button type="button" className={styles.backChip} aria-label={text("backToGame")} onClick={exitToGame}>
              <FiArrowLeft size={21} aria-hidden />
              <span>{text('back')}</span>
            </button>
            <h1>{text("leaderboard")}</h1>
          </div>

          <div className={styles.controls}>
            <div className={styles.modeControls} style={{ '--index': ['elo', 'elo2v2', 'xp'].indexOf(view.mode) }}>
              {[
                ['elo', text('elo')],
                ['elo2v2', withFallback(text, 'leaderboardTab2v2', '2v2')],
                ['xp', text('xp')],
              ].map(([mode, label]) => (
                <button key={mode} type="button" aria-pressed={view.mode === mode} onClick={() => switchView({ mode })}>
                  {label}
                </button>
              ))}
            </div>
            {boardSwitch([
              [text('allTime'), !view.pastDay, { pastDay: false }],
              [text('pastDay'), view.pastDay, { pastDay: true }],
            ])}
            <button
              type="button"
              className={`${styles.countryButton} ${view.country ? styles.countryButtonOn : ''}`}
              aria-haspopup="dialog"
              aria-label={`${withFallback(text, 'leaderboardCountryFilter', 'Filter by flag')}: ${countryLabel}`}
              title={countryLabel}
              onClick={() => countryDialog.current.showModal()}
            >
              <span key={view.country} className={styles.flagIcon}>
                {view.country
                  ? <CountryFlag countryCode={view.country} marginRight="0" />
                  : <FiGlobe size={17} aria-hidden />}
              </span>
              <FiChevronDown size={14} aria-hidden />
            </button>
            {team && boardSwitch([
              [withFallback(text, 'leaderboardDuos', 'Duos'), view.board2v2 === 'duos', { board2v2: 'duos' }],
              [withFallback(text, 'leaderboardPlayers', 'Players'), view.board2v2 === 'players', { board2v2: 'players' }],
            ], styles.teamControls)}
          </div>
          <CountryDialog
            dialogRef={countryDialog}
            current={view.country}
            myCountry={leaderboardData?.myCountryCode}
            lang={lang}
            text={text}
            onClose={() => closeDialog(countryDialog.current)}
            onPick={code => closeDialog(countryDialog.current, () => switchView({ country: code }))}
          />
        </div>

        {error && (
          <div className={styles.statusMessage}>
            <p>{text("error")}</p>
          </div>
        )}

        {loading && (
          <div className={styles.loadingMessage}>
            <div className={styles.spinner}></div>
            <p>{text("loading")}...</p>
          </div>
        )}


        {boardShown && (
          <div
            key={boardKey}
            ref={boardRef}
            className={`${styles.leaderboardContainer} ${refreshing ? styles.refreshing : ''} ${revealing === boardKey ? styles.revealing : ''}`}
          >
            {session && result.forMode === 'duos' && leaderboardData?.myDuos?.length > 0 && (
              <div className={`${styles.myRankCard} ${styles.myDuosCard}`}>
                <div className={styles.myDuosHead}>
                  <span className={styles.myRankLabel}>{withFallback(text, 'leaderboardYourDuos', 'Your duos')}</span>
                  {leaderboardData.myDuoCount > leaderboardData.myDuos.length && (
                    <span className={styles.myDuosCount}>
                      {withFallback(text, 'leaderboardDuoPartners', '{{count}} partners', { count: leaderboardData.myDuoCount })}
                    </span>
                  )}
                </div>
                {leaderboardData.myDuos.map(duo => (
                  <div key={duo.partner.username} className={styles.myDuoRow}>
                    <div className={styles.rankBadge}>#{duo.rank}</div>
                    <div className={styles.myDuoPartner}>
                      <PlayerName user={duo.partner} />
                    </div>
                    <div className={styles.myDuoScore}>
                      <span className={styles.playerScore}>{duo.wins}<span className={styles.scoreType}>{winsLabel(text, duo.wins)}</span></span>
                      <span className={styles.duoLosses}>{lossesLabel(text, duo.losses)}</span>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {session && result.forMode !== 'duos' && leaderboardData?.myRank && (
              <div className={styles.myRankCard} data-row={MY_RANK_ROW}>
                <div key={leaderboardData.myRank} className={`${styles.rankBadge} ${styles.rankSwap}`}>#{leaderboardData.myRank}</div>
                <div className={styles.playerInfo}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px'}}>
                    <span className={styles.playerName}>
                      <GlowName name={session.token.username} glow={leaderboardData.myNameGlow} />
                    </span>
                    {leaderboardData.myCountryCode && <CountryFlag countryCode={leaderboardData.myCountryCode} style={{ fontSize: '0.9em' }} />}
                    {leaderboardData.myRankHidden && <span className={styles.inactivePill}>{withFallback(text, 'leaderboardInactiveYou', 'Inactive')}</span>}
                  </div>
                  <span className={styles.playerScore}>
                    {formatScore(result.forElo ? leaderboardData?.myElo : leaderboardData?.myXp, result.forPastDay)}
                    <span className={styles.scoreType}>{text(result.forElo ? 'elo' : 'xp')}</span>
                  </span>
                </div>
                <div className={styles.myRankLabel}>{text('yourRank')}</div>
              </div>
            )}

            <div className={styles.leaderboardList}>
              {(leaderboardData?.leaderboard?.length > 0 || activityDays > 0) && (
                <h2 className={styles.sectionLabel}>{result.forCountry
                  ? withFallback(text, 'leaderboardInCountry', '{{heading}} in {{country}}', {
                    heading: boardHeading, country: nameFromCode(result.forCountry, lang) || result.forCountry,
                  })
                  : boardHeading}</h2>
              )}
              {activityDays > 0 && (
                <div className={styles.activityLine}>
                  <span key={String(view.showInactive)} className={styles.activityLabel}>
                    {view.showInactive
                      ? withFallback(text, 'leaderboardInactiveShown', 'This view includes inactive players.')
                      : withFallback(text, 'leaderboardInactiveNote', "Played ranked in the last {{days}} days", { days: activityDays })}
                  </span>
                  <button type="button" onClick={() => switchView({ showInactive: !view.showInactive })}>
                    <span key={String(view.showInactive)} className={styles.activityLabel}>
                      {text(view.showInactive ? 'leaderboardHideInactive' : 'leaderboardShowInactive')}
                    </span>
                  </button>
                </div>
              )}
              {leaderboardData?.leaderboard?.length === 0 && (
                <p className={styles.emptyBoard}>
                  {view.country ? withFallback(text, 'leaderboardCountryEmpty', 'No one with this flag yet') : text('noEntriesYet')}
                </p>
              )}
              {result.forMode === 'duos' && leaderboardData?.leaderboard?.map((duo, index) => {
                const rank = duo.rank ?? index + 1;
                const me = session?.token?.username?.toLowerCase();
                const mine = me && duo.players.some(p => p.username.toLowerCase() === me);
                return <div key={index} style={rowDelay(index)} className={`${styles.leaderboardItem} ${styles.duoRow} ${tierClass(rank)} ${mine ? styles.mineRow : ''}`}>
                  <div className={`${styles.rankNumber} ${rank === 1 ? styles.first : rank === 2 ? styles.second : rank === 3 ? styles.third : ''}`}>
                    {rank <= 3 ? <span className={`${styles.medal} ${styles[`medal${rank}`]}`}>{rank}</span> : `#${rank}`}
                  </div>

                  <div className={`${styles.playerDetails} ${styles.duoNames}`}>
                    <PlayerName user={duo.players[0]} />
                    <PlayerName user={duo.players[1]} />
                  </div>

                  <div className={styles.scoreContainer}>
                    <span className={styles.score}>{duo.wins}<span className={styles.scoreType}>{winsLabel(text, duo.wins)}</span></span>
                    <span className={styles.duoLosses}>{lossesLabel(text, duo.losses)}</span>
                  </div>
                </div>;
              })}
              {result.forMode !== 'duos' && leaderboardData && leaderboardData.leaderboard && leaderboardData.leaderboard.map((user, index) => {
                const rank = user.rank ?? index + 1;
                return <div key={user.username ?? index} data-row={user.username} style={rowDelay(index)} className={`${styles.leaderboardItem} ${tierClass(rank)}`}>
                  <div className={`${styles.rankNumber} ${rank === 1 ? styles.first : rank === 2 ? styles.second : rank === 3 ? styles.third : ''}`}>
                    {rank <= 3 ? <span className={`${styles.medal} ${styles[`medal${rank}`]}`}>{rank}</span> : `#${rank}`}
                  </div>

                  <div className={styles.playerDetails}>
                    <PlayerName user={user} />
                  </div>

                  <div className={styles.scoreContainer}>
                    <span className={styles.score}>
                      {formatScore(result.forElo ? user?.elo : user?.totalXp, result.forPastDay)}
                    </span>
                    <span className={styles.scoreLabel}>{text(result.forElo ? 'elo' : 'xp')}</span>
                  </div>
                </div>;
              })}
            </div>
          </div>
        )}
      </main>
    </div>
  );
};

export default Leaderboard;
