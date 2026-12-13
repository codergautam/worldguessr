// The Quizzes page, in the home menu's own style. Wide screens: the modes are
// rows on the green wash (a plate slides to the shown one; past five modes
// they fall into groups and the rows shrink to fit), and the card on the
// right shows that mode: a live preview, what it is, its rules, the region,
// Play and Party. Narrow screens: the list is the page and a tap opens the
// same card as a bottom sheet.
//
// Back restores the hub immediately. Play expands the card into the round.

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  IoCheckbox, IoCheckmark, IoChevronUp, IoChevronForward, IoClose, IoPeopleOutline, IoPlay, IoSquareOutline,
} from 'react-icons/io5';
import { useTranslation } from '@/components/useTranslations';
import { quizOf, QUIZ_IDS, MODE_LABEL_KEYS, groupKey, quizKey } from '../modes/quizClient';
import {
  HUB_GROUPED as GROUPED, HUB_GROUPS as GROUPS, HUB_LAUNCH_MS, HUB_ORDER as ORDER, fmtBest, maxBest,
  regionsOf, defaultRegion, isRegionOf, flagSrc, manyRegions, regionStoreKey, regionLabel, islandOption, playChoice, hubAskKeys,
} from '../../shared/modes/client.js';
import { bestId, bestBoards, hubBoard } from '../../shared/modes/run.js';
import nameFromCode from '../utils/nameFromCode';
import { hubView } from './hubPreviews';
import gameStorage from '../utils/localStorage';
import { readBest } from './runStore';
import { QuizAbout } from './QuizAbout';

// A race (Countries) with its island nations on the board too.
const ISLANDS_KEY = 'wg_quiz_islands';
// Hover shows a row's mode after a short intent delay, and after a longer
// one while the pointer heads for the card, so crossing other rows on the
// way there keeps the mode the player is going to.
const HOVER_INTENT_MS = 90;
const AIM_MS = 320;
// Narrow screens: the list is the page, the card a bottom sheet. Same query
// in styles/quiz.css.
const SHEET_QUERY = '(max-width: 699.98px) and (min-height: 521px), (max-width: 699.98px) and (orientation: portrait)';
const STACKED_QUERY = '(max-width: 1039.98px) and (min-height: 521px), (max-width: 1039.98px) and (orientation: portrait)';
// With a mouse, hover shows a mode, so a click on its row plays it.
const HOVER_QUERY = '(hover: hover) and (pointer: fine)';
const matches = (q) => typeof window !== 'undefined' && !!window.matchMedia?.(q).matches;
// Wide screens: the tallest row (px) that lets the list fit; below ROW_MIN
// the list scrolls instead.
const ROW_MAX = GROUPED ? 64 : 96;
const ROW_MIN = 42;
// Keep overflow hidden until both the wash and last row have settled.
const ENTRANCE_MS = Math.max(600, 450 + 40 + Math.min(ORDER.length - 1, 10) * 35);
// The open sheet's mode for this tab, so a reload can bring the sheet back.
const SHEET_KEY = 'wg_quiz_sheet';
function sheetStore(id) {
  try {
    if (id === undefined) return window.sessionStorage.getItem(SHEET_KEY);
    if (id) window.sessionStorage.setItem(SHEET_KEY, id);
    else window.sessionStorage.removeItem(SHEET_KEY);
  } catch {}
  return null;
}
let reloadHandled = false;
// Is the current history entry an open sheet's (by its state, or by the
// tab's copy once Next has replaced that state)? useQuizScreens replaces
// such an entry instead of stacking on it.
export function onSheetEntry() {
  return !!(window.history.state?.wgQuizSheet || sheetStore());
}

// False on the first render and set before the first paint: /quizzes is in
// the server's HTML, which cannot know the screen, and hydration must match it.
function useMatch(query) {
  const [on, setOn] = useState(false);
  useLayoutEffect(() => {
    const mq = window.matchMedia(query);
    const sync = () => setOn(mq.matches);
    sync();
    mq.addEventListener('change', sync);
    return () => mq.removeEventListener('change', sync);
  }, [query]);
  return on;
}

export default function QuizzesPage({ initialMode, onPlay, onParty, partyEnabled = true, fromRun = false, historyOk = true, backRef, landing = false }) {
  const { t: text, lang } = useTranslation('common');
  const [mode, setMode] = useState(() => (QUIZ_IDS.includes(initialMode) ? initialMode : ORDER[0]));
  // The chosen region of each list (regionStoreKey): the continents, shared
  // by the map quizzes, and a list of its own for a mode that has one.
  const [regions, setRegions] = useState({});
  const [islands, setIslandsState] = useState(false);
  const [best, setBest] = useState({});
  const [launching, setLaunching] = useState(false);
  // Scrolling waits for the entrance: mid-slide the card counts as content
  // below the fold, and a scrollbar would flash in and out.
  const [returning] = useState(fromRun);
  const [settled, setSettled] = useState(fromRun);
  const [sheet, setSheet] = useState(false);
  // The previews deal a random hand, so they are not in the server's HTML.
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const narrow = useMatch(SHEET_QUERY);
  const stacked = useMatch(STACKED_QUERY);
  const open = sheet && narrow;
  const busy = launching;

  const rowsRef = useRef({});
  const listRef = useRef(null);
  const railRef = useRef(null);
  const titleRef = useRef(null);
  const markerRef = useRef(null);
  const showRef = useRef(null);
  const scrimRef = useRef(null);
  const trackRef = useRef(null);
  const aboutRef = useRef(null);
  const hoverRef = useRef(null);
  const aimRef = useRef({ x: null, y: 0, vx: 0, vy: 0 });
  const dragRef = useRef(null);
  const swallowRef = useRef(false);
  const modeRef = useRef(mode);
  modeRef.current = mode;
  const openRef = useRef(open);
  openRef.current = open;
  const sheetRef = useRef(sheet);
  sheetRef.current = sheet;
  // A preview mounts the first time its mode shows and then stays.
  const seenRef = useRef(new Set());
  seenRef.current.add(mode);
  const [pill, setPill] = useState(null);

  useEffect(() => {
    const t = returning ? null : setTimeout(() => setSettled(true), ENTRANCE_MS);
    const saved = {};
    for (const id of QUIZ_IDS) {
      const key = regionStoreKey(id);
      const r = gameStorage.getItem(key);
      if (!(key in saved) && isRegionOf(id, r)) saved[key] = r;
    }
    setRegions(saved);
    if (gameStorage.getItem(ISLANDS_KEY) === '1') setIslandsState(true);
    const b = {};
    for (const id of QUIZ_IDS) {
      for (const board of bestBoards(id)) b[bestId(id, board)] = readBest(id, board);
    }
    setBest(b);
    // Browser Back closes the sheet; Forward reopens it. A reload loses the
    // entry's state (Next replaces it), so the first hub after a reload
    // reopens the sheet from the tab's copy.
    const reloaded = window.performance?.getEntriesByType?.('navigation')[0]?.type === 'reload';
    const restore = historyOk && reloaded && !reloadHandled ? sheetStore() : null;
    reloadHandled = true;
    const fromHistory = (fallback) => {
      const id = window.history.state?.wgQuizSheet || fallback;
      const on = QUIZ_IDS.includes(id);
      if (on) setMode(id);
      setSheet(on);
      sheetStore(on ? id : null);
    };
    fromHistory(restore);
    const onPop = () => fromHistory(null);
    window.addEventListener('popstate', onPop);
    return () => {
      clearTimeout(t);
      clearTimeout(hoverRef.current);
      window.removeEventListener('popstate', onPop);
      sheetStore(null);
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const quiz = quizOf(mode);
  const regionFor = (id) => {
    const r = regions[regionStoreKey(id)];
    return isRegionOf(id, r) ? r : defaultRegion(id);
  };
  const region = regionFor(mode);
  const countryPicker = narrow && manyRegions(mode);
  const pickerRef = useRef(null);
  useEffect(() => {
    if (!open) pickerRef.current?.close();
  }, [open]);

  // One region for every map quiz (Flags and Shapes), so a row can start its
  // quiz at once; a mode with its own list keeps its own.
  const setRegion = (value) => {
    const key = regionStoreKey(mode);
    setRegions((prev) => ({ ...prev, [key]: value }));
    try { gameStorage.setItem(key, value); } catch {}
  };
  const setIslands = (on) => {
    setIslandsState(on);
    try { gameStorage.setItem(ISLANDS_KEY, on ? '1' : '0'); } catch {}
  };
  // The best the hub shows: a race's is for the whole world only (a
  // continent run never sets one, so none shows beside it), and for the
  // board the Island nations check picks: the longer board has its own.
  // A mode with its own regions shows the chosen one's (hubBoard).
  const bestOf = (id) => {
    const board = hubBoard(id, regionFor(id), islands);
    return board === null ? 0 : best[bestId(id, board)];
  };

  // The regions' rule slides to the chosen word (words differ in width, and
  // on a phone they wrap to more than one row). The words' box is as tall as
  // their rows, and its height eases when a mode with another list (more or
  // fewer rows) is shown; the first one is set with no ease.
  useLayoutEffect(() => {
    const track = trackRef.current;
    if (!track) return undefined;
    const scroller = track.parentElement;
    const place = () => {
      const h = `${track.offsetHeight}px`;
      if (!scroller.style.height) {
        scroller.style.transition = 'none';
        scroller.style.height = h;
        scroller.getBoundingClientRect();
        scroller.style.transition = '';
      } else scroller.style.height = h;
      const chip = track.querySelector('[aria-pressed="true"]');
      if (!chip) return;
      setPill({ x: chip.offsetLeft, y: chip.offsetTop, w: chip.offsetWidth, h: chip.offsetHeight });
      const left = chip.offsetLeft - (scroller.clientWidth - chip.offsetWidth) / 2;
      scroller.scrollTo({ left: Math.max(0, left), behavior: 'smooth' });
    };
    place();
    // The track, and each word: in the wrapped rows a word can change width
    // (a language change, a late font) without the track changing size.
    const ro = new ResizeObserver(place);
    ro.observe(track);
    track.querySelectorAll('.quizzesPage__chip').forEach((c) => ro.observe(c));
    document.fonts?.ready.then(place);
    return () => ro.disconnect();
  }, [region, mode, countryPicker]);

  // The plate goes to the shown row (rows differ in height on phones, and
  // group headings sit between them).
  const placeMarker = (jump) => {
    const marker = markerRef.current;
    const row = rowsRef.current[modeRef.current];
    if (!marker || !row) return;
    if (jump) marker.style.transition = 'none';
    marker.style.transform = `translateY(${row.offsetTop}px)`;
    marker.style.height = `${row.offsetHeight}px`;
    if (jump) {
      marker.getBoundingClientRect();
      marker.style.transition = '';
    }
  };
  useLayoutEffect(() => placeMarker(false), [mode]);

  // The text cell is as tall as the shown mode's words (its height eases),
  // so when a line goes (the best line on a continent) or a mode is shorter,
  // the regions and the picture above slide into the room, never a gap.
  useLayoutEffect(() => {
    const cell = aboutRef.current;
    const on = cell?.querySelector('.quizzesPage__aboutMode.is-on');
    if (!on) return undefined;
    const fit = () => { cell.style.height = `${on.offsetHeight}px`; };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(on);
    return () => ro.disconnect();
  }, [mode]);

  // Wide screens: rows share the rail's height, so 3 modes stay big and 12
  // stay readable; the list scrolls only when even ROW_MIN does not fit.
  useLayoutEffect(() => {
    const list = listRef.current;
    const fit = () => {
      list.classList.remove('is-scroll');
      list.style.maxHeight = '';
      list.style.removeProperty('--qh-fit');
      if (!matches(SHEET_QUERY)) {
        const rail = railRef.current;
        const avail = rail.clientHeight - titleRef.current.offsetHeight - (parseFloat(getComputedStyle(rail).rowGap) || 0);
        let h = ROW_MAX;
        list.style.setProperty('--qh-fit', `${h}px`);
        while (h > ROW_MIN && list.scrollHeight > avail) {
          h -= 2;
          list.style.setProperty('--qh-fit', `${h}px`);
        }
        if (list.scrollHeight > avail + 1) {
          list.classList.add('is-scroll');
          list.style.maxHeight = `${avail}px`;
        }
      }
      placeMarker(true);
    };
    fit();
    // After layout, so the rail and the title already have their new size.
    const ro = new ResizeObserver(fit);
    ro.observe(railRef.current);
    ro.observe(titleRef.current);
    document.fonts?.ready.then(fit);
    return () => ro.disconnect();
  }, [narrow]); // eslint-disable-line react-hooks/exhaustive-deps

  const show = (id) => {
    clearTimeout(hoverRef.current);
    if (!busy) setMode(id);
  };
  const play = (id) => {
    clearTimeout(hoverRef.current);
    if (busy) return;
    setMode(id);
    setLaunching(true);
    // Island states join the full board only.
    const choice = playChoice(id, regionFor(id), islands);
    onPlay(id, choice.region, choice.islands);
  };
  const party = (id) => {
    clearTimeout(hoverRef.current);
    if (busy) return;
    onParty(id, regionFor(id));
  };

  // ---- the sheet (narrow screens) ----
  // It has its own history entry, so Back (browser, phone, navbar) closes it.
  const openSheet = (id) => {
    if (busy) return;
    setMode(id);
    setSheet(true);
    sheetRef.current = true;
    if (historyOk && !onSheetEntry()) window.history.pushState({ wgQuizzes: true, wgQuizSheet: id }, '');
    if (historyOk) sheetStore(id);
  };
  // Once per sheet: a second tap before the re-render must not go Back twice.
  const closeSheet = () => {
    if (!sheetRef.current) return;
    sheetRef.current = false;
    setSheet(false);
    const back = historyOk && onSheetEntry();
    sheetStore(null);
    if (back) window.history.back();
  };
  // A sheet the layout no longer shows (a phone turned to landscape, a
  // window made wider) ends, with its history entry.
  useEffect(() => {
    if (sheet && !narrow && !busy) closeSheet();
  }, [sheet, narrow]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!backRef) return undefined;
    backRef.current = () => {
      if (!openRef.current) return false;
      closeSheet();
      return true;
    };
    return () => { backRef.current = null; };
  });
  // Focus moves into the open sheet and back to its row; Escape closes it.
  useEffect(() => {
    if (!open) return undefined;
    const sheetEl = showRef.current;
    const rows = rowsRef.current;
    sheetEl?.focus({ preventScroll: true });
    const onKey = (e) => { if (e.key === 'Escape' && !pickerRef.current?.open) closeSheet(); };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      if (sheetEl?.contains(document.activeElement)) rows[modeRef.current]?.focus({ preventScroll: true });
    };
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  // Swipe down to close.
  const onSheetTouchStart = (e) => {
    if (!openRef.current || pickerRef.current?.open) return;
    dragRef.current = { x0: e.touches[0].clientX, y0: e.touches[0].clientY, t0: performance.now(), dy: 0 };
  };
  const onSheetTouchMove = (e) => {
    const drag = dragRef.current;
    if (!drag) return;
    const dy = e.touches[0].clientY - drag.y0;
    if (drag.dy <= 6 && Math.abs(e.touches[0].clientX - drag.x0) > Math.max(6, Math.abs(dy))) {
      dragRef.current = null;
      return;
    }
    drag.dy = Math.max(0, dy);
    if (drag.dy > 6) {
      const el = showRef.current;
      el.style.transition = 'none';
      el.style.transform = `translateY(${drag.dy}px)`;
      scrimRef.current.style.opacity = String(Math.max(0, 1 - drag.dy / (el.offsetHeight + 24)));
    }
  };
  const resetDrag = () => {
    dragRef.current = null;
    showRef.current.style.transition = '';
    showRef.current.style.transform = '';
    scrimRef.current.style.opacity = '';
  };
  const onSheetTouchEnd = () => {
    const drag = dragRef.current;
    if (!drag) return;
    const v = drag.dy / Math.max(1, performance.now() - drag.t0);
    swallowRef.current = drag.dy > 8;
    resetDrag();
    if (drag.dy > 120 || (drag.dy > 36 && v > 0.55)) closeSheet();
  };

  // ---- rows ----
  // The pointer's heading, for the longer hover delay while it aims at the
  // card (the line along its motion meets the card's near edge).
  const onRailMove = (e) => {
    const a = aimRef.current;
    if (a.x !== null) {
      a.vx = a.vx * 0.5 + (e.clientX - a.x) * 0.5;
      a.vy = a.vy * 0.5 + (e.clientY - a.y) * 0.5;
    }
    a.x = e.clientX;
    a.y = e.clientY;
  };
  const aimingAtCard = () => {
    const a = aimRef.current;
    const card = showRef.current?.getBoundingClientRect();
    if (!card || a.vx <= 0.5) return false;
    const y = a.y + a.vy * ((card.left - a.x) / a.vx);
    return y >= card.top && y <= card.bottom;
  };
  const onRowEnter = (id) => (e) => {
    if (e.pointerType !== 'mouse' || narrow) return;
    clearTimeout(hoverRef.current);
    hoverRef.current = setTimeout(() => show(id), aimingAtCard() ? AIM_MS : HOVER_INTENT_MS);
  };
  // Phones open the sheet; a mouse plays (hover already showed the mode);
  // a touch on a wide screen shows the mode, and Play is in the card.
  const onRowClick = (id) => (e) => {
    if (busy) return;
    if (matches(SHEET_QUERY)) { openSheet(id); return; }
    const pointer = e.nativeEvent?.pointerType;
    if (matches(HOVER_QUERY) && pointer !== 'touch' && pointer !== 'pen') play(id);
    else show(id);
  };
  // Up/Down move along the rows (on wide screens focus shows each mode).
  const onRowsKey = (e) => {
    const i = ORDER.findIndex((id) => rowsRef.current[id] === document.activeElement);
    if (i < 0) return;
    const n = ORDER.length;
    const to = { ArrowDown: (i + 1) % n, ArrowUp: (i + n - 1) % n, Home: 0, End: n - 1 }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    rowsRef.current[ORDER[to]]?.focus();
  };

  const [bestPre, bestPost] = text('quizBest', { score: '\u0001' }).split('\u0001');
  // The word alone, for the line above a row's number.
  const bestWord = `${bestPre}${bestPost}`.trim();
  // A mode's record, with the most a run can score beside it (a race's
  // record is a time and has no maximum).
  const record = (id) => {
    const max = maxBest(id);
    return <>{fmtBest(id, bestOf(id))}{max ? <span className="quizzesPage__of"> / {max.toLocaleString()}</span> : null}</>;
  };
  // The hub's line for a mode: the chosen region's ("Find all 50 US states"),
  // else its own (quiz<Id>Ask) where the round's prompt points at a stimulus
  // the hub does not show ("Find this country"), else the prompt.
  const hubAsk = (id) => {
    const keys = hubAskKeys(id, regionFor(id));
    const own = keys.map((key) => [key, text(key)]).find(([key, s]) => s && s !== key);
    return own ? own[1] : text(keys[keys.length - 1]);
  };
  const regionName = (r) => regionLabel(mode, r, { t: text, countryName: (c) => nameFromCode(c, lang) });
  // The one line under the question, where the mode has one (States has
  // none: its country's line says it all).
  const tagline = (id) => {
    const key = quizKey(id, 'Tagline');
    const s = text(key);
    return s && s !== key ? s : null;
  };
  const name = text(MODE_LABEL_KEYS[mode]);
  const { Tile: ShownTile } = hubView(quiz);

  const regionButtons = regionsOf(mode).map((r) => (
    <button
      key={r}
      type="button"
      className="quizzesPage__chip"
      aria-pressed={r === region}
      onClick={() => !busy && setRegion(r)}
    >
      {regionName(r)}
    </button>
  ));
  const playButton = (
    <button type="button" className="quizzesPage__play" onClick={() => play(mode)} disabled={busy}>
      {text('quizPlay')}
      <IoPlay aria-hidden="true" />
    </button>
  );
  const showIslands = islandOption(mode, region);
  const keepIslandSpace = stacked && islandOption(mode, 'all');
  const showParty = partyEnabled && !quiz.race;

  let rowIndex = 0;
  const row = (id) => {
    const i = rowIndex++;
    const q = quizOf(id);
    const { Tile } = hubView(q);
    const on = !narrow && id === mode;
    const summaryKey = quizKey(id, 'Summary');
    const summary = narrow && text(summaryKey);
    return (
      <button
        key={id}
        ref={(el) => { rowsRef.current[id] = el; }}
        type="button"
        className={`quizzesPage__mode${on ? ' quizzesPage__mode--on' : ''}`}
        // one Tab stop for the list (arrows move along it); on phones focus
        // does not pick a mode, so every row keeps its stop
        tabIndex={on || narrow ? 0 : -1}
        style={{ '--i': i }}
        onClick={onRowClick(id)}
        onFocus={() => { if (!matches(SHEET_QUERY)) show(id); }}
        onPointerEnter={onRowEnter(id)}
        onPointerLeave={() => clearTimeout(hoverRef.current)}
        disabled={busy}
      >
        <span className={`quizzesPage__tile quizzesPage__tile--${q.stimulus}`}><Tile mode={id} /></span>
        <span className="quizzesPage__label">
          {/* One line: the name, then the row's far end (the record, or
              "Play" on the shown row). The end is on the line only while the
              whole name fits beside it (styles: .quizzesPage__line). */}
          <span className="quizzesPage__line">
            <span className="quizzesPage__name">{text(MODE_LABEL_KEYS[id])}</span>
            <span className="quizzesPage__end">
              {bestOf(id) > 0 && (
                <span className="quizzesPage__meta">
                  <span className="quizzesPage__metaLabel">{bestWord}</span>
                  <span className="quizzesPage__metaNum">{record(id)}</span>
                </span>
              )}
              {/* a mouse plays from the shown row; it says so */}
              <span className="quizzesPage__go" aria-hidden="true">
                <span className="quizzesPage__goPlay">{text('quizPlay')}<IoPlay /></span>
              </span>
            </span>
          </span>
          {summary && summary !== summaryKey && <span className="quizzesPage__summary">{summary}</span>}
        </span>
        <IoChevronForward className="quizzesPage__chev" aria-hidden="true" />
      </button>
    );
  };

  return (
    <div
      style={{ '--qh-exit-time': `${HUB_LAUNCH_MS}ms` }}
      className={`quizzesPage${GROUPED ? ' quizzesPage--many' : ''}${settled ? ' quizzesPage--settled' : ''}${open ? ' quizzesPage--sheet' : ''}${returning ? ' quizzesPage--returning' : ''}${launching ? ` quizzesPage--launch${quizOf(mode)?.input === 'choice' ? ' quizzesPage--toboard' : ''}` : ''}`}
    >
      <div className="quizzesPage__wash" aria-hidden="true" />
      <div className="quizzesPage__layout">
        <section
          ref={railRef}
          className="quizzesPage__rail"
          onPointerMove={onRailMove}
          onPointerLeave={() => { aimRef.current = { x: null, y: 0, vx: 0, vy: 0 }; }}
          inert={open || undefined}
        >
          <h1 ref={titleRef} className="quizzesPage__title wg_font">{text('quizModes')}</h1>
          <div ref={listRef} className="quizzesPage__modes" onKeyDown={onRowsKey}>
            <span
              ref={markerRef}
              className="quizzesPage__marker"
              style={{ '--i': ORDER.indexOf(mode) }}
              aria-hidden="true"
            />
            {GROUPS.map((g) => {
              const ids = ORDER.filter((id) => !g || quizOf(id).group === g);
              return (
                <div key={g || 'all'} className="quizzesPage__group">
                  {g && <p className="quizzesPage__ghead" style={{ '--i': rowIndex }}>{text(groupKey(g))}</p>}
                  {ids.map(row)}
                </div>
              );
            })}
          </div>
        </section>

        <div ref={scrimRef} className="quizzesPage__scrim" onClick={closeSheet} aria-hidden="true" />
        <section
          ref={showRef}
          className="quizzesPage__show"
          aria-live={narrow ? undefined : 'polite'}
          role={narrow ? 'dialog' : undefined}
          aria-modal={open || undefined}
          aria-label={narrow ? name : undefined}
          tabIndex={narrow ? -1 : undefined}
          onTouchStart={onSheetTouchStart}
          onTouchMove={onSheetTouchMove}
          onTouchEnd={onSheetTouchEnd}
          onTouchCancel={() => { if (dragRef.current) resetDrag(); }}
          onClickCapture={(e) => {
            if (!swallowRef.current) return;
            swallowRef.current = false;
            e.stopPropagation();
            e.preventDefault();
          }}
        >
          <span className="quizzesPage__grab" aria-hidden="true" />
          <div className="quizzesPage__shead">
            <span className={`quizzesPage__tile quizzesPage__tile--${quiz.stimulus}`}><ShownTile mode={mode} /></span>
            {/* a small label: the question below is the sheet's title */}
            <span className="quizzesPage__sname">{name}</span>
            <button type="button" className="quizzesPage__close" onClick={closeSheet} aria-label={text('close')}>
              <IoClose aria-hidden="true" />
            </button>
          </div>

          <div className="quizzesPage__stage">
            {mounted && ORDER.filter((id) => seenRef.current.has(id)).map((id) => {
              const q = quizOf(id);
              const { Preview } = hubView(q);
              const on = id === mode && !busy && (!narrow || open);
              return (
                <div key={id} className={`quizzesPage__layer quizzesPage__layer--${q.stimulus}${id === mode ? ' quizzesPage__layer--on' : ''}`} aria-hidden="true">
                  <Preview mode={id} region={regionFor(id)} on={on} />
                </div>
              );
            })}
          </div>

          {/* Every mode's text in one cell, the shown one visible; the cell
              is as tall as the shown mode's words (the effect above). */}
          <div ref={aboutRef} className="quizzesPage__about">
            {ORDER.map((id) => {
              const q = quizOf(id);
              return (
                <div key={id} className={`quizzesPage__aboutMode${id === mode ? ' is-on' : ''}`} aria-hidden={id !== mode}>
                  <div className="quizzesPage__info">
                    {/* keyed by its words: a new region's line (States:
                        each country has its own) fades in while the cell
                        grows to it, instead of lying over the regions */}
                    <h2 key={hubAsk(id)} className="quizzesPage__ask quizzesPage__ask--swap">{hubAsk(id)}</h2>
                    {/* one line under the question (wide screens) */}
                    {tagline(id) && <p className="quizzesPage__lede">{tagline(id)}</p>}
                    {bestOf(id) > 0 && <p key={hubBoard(id, regionFor(id), islands) ?? 'best'} className="quizzesPage__best quizzesPage__best--swap">{bestPre}<b>{record(id)}</b>{bestPost}</p>}
                  </div>
                </div>
              );
            })}
          </div>

          {narrow && playButton}

          {countryPicker && (
            <>
              <button type="button" className="quizzesPage__country" aria-haspopup="dialog" onClick={() => pickerRef.current.showModal()}>
                <span>{text('country')}</span>
                <img src={flagSrc(region, 80)} alt="" />
                {regionName(region)}
                <IoChevronUp aria-hidden="true" />
              </button>
              <dialog ref={pickerRef} className="quizzesPage__picker" aria-label={text('country')}
                onClick={(e) => { if (e.target === e.currentTarget) pickerRef.current.close(); }}>
                <div>
                  <div className="quizzesPage__shead">
                    <span className="quizzesPage__sname">{text('country')}</span>
                    <button type="button" className="quizzesPage__close" aria-label={text('close')} onClick={() => pickerRef.current.close()}><IoClose /></button>
                  </div>
                  <div className="quizzesPage__choices">
                    {regionsOf(mode).map((r) => (
                      <button type="button" key={r} aria-pressed={region === r} onClick={() => {
                        setRegion(r);
                        pickerRef.current.close();
                      }}>
                        <img src={flagSrc(r, 80)} alt="" />
                        {regionName(r)}
                        {region === r && <IoCheckmark aria-hidden="true" />}
                      </button>
                    ))}
                  </div>
                </div>
              </dialog>
            </>
          )}
          {/* The region choice; a mode without regions folds it shut and the
              stage above takes the room (an eased height, never a jump). */}
          {!countryPicker && <div className={`quizzesPage__option${quiz.supportsRegion ? '' : ' is-folded'}`}>
            <div className={`quizzesPage__regions${quiz.supportsRegion ? ' is-on' : ''}`} inert={!quiz.supportsRegion || undefined}>
              <div className="quizzesPage__chips">
                <div ref={trackRef} className="quizzesPage__track" role="group" aria-label={text('quizRegion')}>
                  <span className="quizzesPage__pill" style={pill ? { width: pill.w, height: pill.h, transform: `translate(${pill.x}px, ${pill.y}px)` } : { opacity: 0 }} aria-hidden="true" />
                  {regionButtons.slice(0, -2)}
                  <span className="quizzesPage__lastRegions">{regionButtons.slice(-2)}</span>
                </div>
              </div>
            </div>
          </div>}

          {(!narrow || keepIslandSpace || showParty) && <div className="quizzesPage__actions">
            {!narrow && playButton}
            {/* Play's second button, one slot for two: a race adds the island
                states to the world board (a continent is played in full,
                islands and all); every other mode starts a party. Both stay
                mounted, so a mode or region change eases one out and the
                other in, never a pop. */}
            <span className={`quizzesPage__second${showIslands || keepIslandSpace || showParty ? '' : ' is-empty'}`}>
              <button type="button" className={`quizzesPage__party quizzesPage__islands${showIslands ? '' : ' is-gone'}`} aria-pressed={islands} inert={!showIslands || undefined} onClick={() => !busy && setIslands(!islands)}>
                {islands ? <IoCheckbox aria-hidden="true" /> : <IoSquareOutline aria-hidden="true" />}
                {text('quizIslands')}
              </button>
              {partyEnabled && (
                <button type="button" className={`quizzesPage__party${quiz.race ? ' is-gone' : ''}`} inert={quiz.race || undefined} onClick={() => party(mode)} disabled={busy}>
                  <IoPeopleOutline aria-hidden="true" />
                  {text('quizParty')}
                </button>
              )}
            </span>
          </div>}
        </section>
      </div>
      {landing && <QuizAbout />}
    </div>
  );
}
