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
  IoTrophy, IoTimeOutline, IoCheckbox, IoCheckmark, IoInformationCircleOutline, IoChevronUp, IoChevronForward, IoClose, IoPeopleOutline, IoPlay, IoSquareOutline,
} from 'react-icons/io5';
import { useTranslation } from '@/components/useTranslations';
import { quizOf, QUIZ_IDS, MODE_LABEL_KEYS, groupKey, quizKey } from '../modes/quizClient';
import {
  HUB_GROUPED as GROUPED, HUB_GROUPS as GROUPS, HUB_LAUNCH_MS, HUB_ORDER as ORDER, standingTime, fmtBest, maxBest,
  regionsOf, defaultRegion, isRegionOf, flagSrc, regionStoreKey, regionLabel, islandOption, playChoice, hubAskKeys, sheetDismissal,
} from '../../shared/modes/client.js';
import { bestId, bestBoards, hubBoard } from '../../shared/modes/run.js';
import sendEvent from '../utils/sendEvent';
import nameFromCode from '../utils/nameFromCode';
import { hubView } from './hubPreviews';
import { SmallNationsDialog } from './SmallNationsInfo';
import gameStorage from '../utils/localStorage';
import { readBest } from './runStore';
import { QuizAbout } from './QuizAbout';
import CountryFlag from '../utils/countryFlag';
import { NO_PROFILE_LINKS } from '../utils/externalLinks';
import { navigate } from '@/lib/basePath';
import { partyMapImage } from '../../shared/game/partyMapImage';

// A race (Countries) with its small nations on the board too.
const ISLANDS_KEY = 'wg_quiz_islands';
// Hover shows a row's mode after a short intent delay, and after a longer
// one while the pointer heads for the card, so crossing other rows on the
// way there keeps the mode the player is going to.
const HOVER_INTENT_MS = 90;
const AIM_MS = 320;
// Narrow screens: the list is the page, the card a bottom sheet. Same query
// in styles/quiz.css.
const SHEET_QUERY = '(max-width: 699.98px) and (min-height: 521px), (max-width: 699.98px) and (orientation: portrait)';
const COMPACT_BOARD_QUERY = '(max-width: 399.98px), (max-width: 699.98px) and (max-height: 700.98px), (orientation: landscape) and (max-height: 520.98px) and (max-width: 959.98px)';
const STACKED_QUERY = '(max-width: 1039.98px) and (min-height: 521px), (max-width: 1039.98px) and (orientation: portrait)';
// With a mouse, hover shows a mode, so a click on its row plays it.
const HOVER_QUERY = '(hover: hover) and (pointer: fine)';
const matches = (q) => typeof window !== 'undefined' && !!window.matchMedia?.(q).matches;
// Wide screens: the tallest row (px) that lets the list fit; below ROW_MIN
// the list scrolls instead.
const ROW_MAX = GROUPED ? 64 : 96;
const ROW_MIN = 42;
// Keep overflow hidden until both the wash and last row have settled.
const ENTRANCE_MS = Math.max(600, 550 + 40 + Math.min(ORDER.length - 1, 10) * 50);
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

export default function QuizzesPage({ secret, countryCode: playerCountry, initialMode, onPlay, onParty, onJoinParty, partyEnabled = true, fromRun = false, historyOk = true, backRef, landing = false }) {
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
  useEffect(() => {
    if (mounted) sendEvent('quiz_hub_view');
  }, [mounted]);
  const narrow = useMatch(SHEET_QUERY);
  const stacked = useMatch(STACKED_QUERY);
  const open = sheet && narrow;
  const busy = launching;
  const starting = useRef(false);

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
    const onPop = () => {
      // Returning from Small nations leaves the region picker open.
      if (pickerRef.current?.open && window.history.state?.wgQuizDialog) {
        smallNationsRef.current?.close();
        return;
      }
      if (activeDialog.current?.open) closeDialog(activeDialog.current);
      else fromHistory(null);
    };
    window.addEventListener('popstate', onPop);
    return () => {
      clearTimeout(t);
      clearTimeout(hoverRef.current);
      window.removeEventListener('popstate', onPop);
      sheetStore(null);
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const quiz = quizOf(mode);
  const countryCode = mounted ? playerCountry : null;
  const regionFor = (id) => {
    const r = regions[regionStoreKey(id)];
    return isRegionOf(id, r) ? r : defaultRegion(id, countryCode);
  };
  const region = regionFor(mode);
  const compact = useMatch(COMPACT_BOARD_QUERY);
  const tightPanel = useMatch('(max-width: 1439.98px), (max-height: 799.98px)');
  const compactBoard = compact || (!narrow && !quiz.regions && tightPanel);
  // The phone sheet always picks its region from the sliding picker, never a
  // row of words that wraps.
  const boardPicker = quiz.supportsRegion && (compactBoard || narrow);
  // On a tight desktop panel the continent modes use the picker and the
  // country modes the words: both stay mounted so switching between them
  // fades one and eases the other open, never a jump.
  const swapBoard = !narrow && !compact && tightPanel;
  const pickerLabel = text(quiz.regions ? 'country' : 'quizRegion');
  const pickerRef = useRef(null);
  const topRef = useRef(null);
  const [showTop, setShowTop] = useState(false);
  const [rows, setRows] = useState(null);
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
  const friendsRef = useRef(null);
  const smallNationsRef = useRef(null);
  const activeDialog = useRef(null);
  const shortFriends = useMatch('(orientation: landscape) and (max-height: 520.98px) and (max-width: 640px)');
  useEffect(() => {
    if (!open && narrow) pickerRef.current?.close();
  }, [open, narrow]);
  const openPicker = (ref) => {
    clearTimeout(hoverRef.current);
    if (historyOk) window.history.pushState({ wgQuizDialog: pickerRef.current?.open ? 'help' : true }, '');
    activeDialog.current = ref.current;
    ref.current.showModal();
  };
  const leavePicker = () => {
    if (pickerRef.current?.open) {
      activeDialog.current = pickerRef.current;
      if (window.history.state?.wgQuizDialog !== 'help') return;
    }
    if (historyOk && !starting.current && window.history.state?.wgQuizDialog) window.history.back();
  };
  // The region picker slides back down (.is-closing) before it closes; the
  // other dialogs close at once.
  const closeDialog = (dialog) => {
    if (!dialog?.open || dialog.classList.contains('is-closing')) return;
    if (dialog !== pickerRef.current) {
      dialog.close();
      return;
    }
    const done = () => {
      clearTimeout(timer);
      dialog.removeEventListener('animationend', onEnd);
      dialog.classList.remove('is-closing');
      dialog.close();
    };
    const onEnd = (e) => { if (e.target === dialog) done(); };
    const timer = setTimeout(done, 400);
    dialog.addEventListener('animationend', onEnd);
    dialog.classList.add('is-closing');
  };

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
  // board the small nations check picks: the longer board has its own.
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
      // Under the picker (a tight desktop panel) the box is as tall as the
      // picker it sits behind, so a country mode's words ease open from it.
      const picker = boardPicker && scroller.closest('.quizzesPage__show')?.querySelector('.quizzesPage__country');
      const h = `${picker ? picker.offsetHeight : track.offsetHeight}px`;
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
  }, [region, mode, boardPicker, countryCode]);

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
    if (busy || starting.current) return;
    starting.current = true;
    setMode(id);
    setLaunching(true);
    // Small nations join the full board only.
    const choice = playChoice(id, regionFor(id), islands);
    onPlay(id, choice.region, choice.islands);
  };
  const party = (create) => {
    clearTimeout(hoverRef.current);
    if (busy || starting.current || !partyEnabled) return;
    starting.current = true;
    if (!create) {
      onJoinParty(mode);
      return;
    }
    const options = { mode, ...playChoice(mode, region, islands), lengthChoice: 'default' };
    if (!onParty(options)) starting.current = false;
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
      if (activeDialog.current?.open) {
        closeDialog(activeDialog.current);
        return true;
      }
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
    sheetEl.parentElement.style.removeProperty('--qh-swipe-time');
    sheetEl.parentElement.style.removeProperty('--qh-swipe-ease');
    sheetEl?.focus({ preventScroll: true });
    const onKey = (e) => { if (e.key === 'Escape' && !activeDialog.current?.open) closeSheet(); };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      if (sheetEl?.contains(document.activeElement)) rows[modeRef.current]?.focus({ preventScroll: true });
    };
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  // Swipe down to close.
  const onSheetTouchStart = (e) => {
    if (!openRef.current || pickerRef.current?.open) return;
    dragRef.current = { x0: e.touches[0].clientX, y0: e.touches[0].clientY, time: e.timeStamp, dy: 0, velocity: 0 };
  };
  const onSheetTouchMove = (e) => {
    const drag = dragRef.current;
    if (!drag) return;
    const dy = e.touches[0].clientY - drag.y0;
    if (drag.dy <= 6 && Math.abs(e.touches[0].clientX - drag.x0) > Math.max(6, Math.abs(dy))) {
      dragRef.current = null;
      return;
    }
    const dt = e.timeStamp - drag.time;
    if (dt > 0) drag.velocity = (dy - drag.dy) / dt;
    drag.time = e.timeStamp;
    drag.dy = Math.max(0, dy);
    if (drag.dy > 6) {
      const el = showRef.current;
      el.style.transition = 'none';
      scrimRef.current.style.transition = 'none';
      el.style.transform = `translateY(${drag.dy}px)`;
      scrimRef.current.style.opacity = String(Math.max(0, 1 - drag.dy / (el.offsetHeight + 24)));
    }
  };
  const resetDrag = () => {
    dragRef.current = null;
    showRef.current.style.transition = '';
    showRef.current.style.transform = '';
    scrimRef.current.style.transition = '';
    scrimRef.current.style.opacity = '';
  };
  const onSheetTouchEnd = (e) => {
    const drag = dragRef.current;
    if (!drag) return;
    const v = e.timeStamp - drag.time > 80 ? 0 : drag.velocity;
    swallowRef.current = drag.dy > 8;
    if (drag.dy > 120 || (drag.dy > 36 && v > 0.55)) {
      const el = showRef.current;
      const { duration, curve } = sheetDismissal(el.offsetHeight + 24 - drag.dy, v);
      el.parentElement.style.setProperty('--qh-swipe-time', `${duration}ms`);
      el.parentElement.style.setProperty('--qh-swipe-ease', `cubic-bezier(${curve})`);
      closeSheet();
    }
    resetDrag();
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
    const key = quizKey(id, id === 'countries' && !stacked ? 'Summary' : 'Tagline');
    const s = text(key);
    return s && s !== key ? s : null;
  };
  const name = text(MODE_LABEL_KEYS[mode]);
  const { Tile: ShownTile } = hubView(quiz);

  const boardRegions = regionsOf(mode, countryCode);
  const regionButtons = boardRegions.map((r) => (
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
    <>
      <button type="button" className="quizzesPage__play" onClick={() => play(mode)} disabled={busy}>
        {text('quizPlay')}
        <IoPlay aria-hidden="true" />
      </button>
      {partyEnabled && (
        <button type="button" className="quizzesPage__party quizzesPage__friends" aria-haspopup="dialog" aria-label={text('quizPlayWithFriends')}
          onClick={() => openPicker(friendsRef)} disabled={busy}>
          <IoPeopleOutline aria-hidden="true" />
          {text(shortFriends ? 'quizFriendsShort' : 'quizPlayWithFriends')}
        </button>
      )}
    </>
  );
  const showIslands = islandOption(mode, region);
  const keepIslandSpace = stacked && islandOption(mode, 'all');

  const islandButton = (
    <button type="button" className={`quizzesPage__party quizzesPage__islands${showIslands ? '' : ' is-gone'}`}
      aria-pressed={islands} inert={!showIslands || undefined} onClick={() => {
        if (busy) return;
        setIslands(!islands);
        closeDialog(pickerRef.current);
      }}>
      {islands ? <IoCheckbox aria-hidden="true" /> : <IoSquareOutline aria-hidden="true" />}
      {text('quizIncludeSmallNations')}
    </button>
  );

  const boardOptions = (
    <div className={`quizzesPage__boardOptions${showIslands || keepIslandSpace ? '' : ' is-folded'}`}>
      {islandButton}
      <button type="button" className={`quizzesPage__party quizzesPage__smallHelp${showIslands ? '' : ' is-gone'}`}
        inert={!showIslands || undefined} aria-haspopup="dialog" aria-label={text('quizSmallNationsTitle')}
        onClick={() => openPicker(smallNationsRef)}>
        <IoInformationCircleOutline aria-hidden="true" />
      </button>
    </div>
  );

  // The picker keeps its last words while it fades out for a country mode.
  const pickerFaceRef = useRef(null);
  if (boardPicker) {
    pickerFaceRef.current = (
      <>
        {!(compactBoard || swapBoard) && <span>{pickerLabel}</span>}
        {quiz.regions && <img src={flagSrc(region, 80)} alt="" />}
        {regionName(region)}{showIslands && islands && ` · ${text('quizIslands')}`}
        <IoChevronUp aria-hidden="true" />
      </>
    );
  }
  const pickerFace = pickerFaceRef.current;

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
        // Closing the board picker over a row fires enter under a stationary mouse.
        onPointerEnter={compact ? undefined : onRowEnter(id)}
        onPointerMove={compact ? onRowEnter(id) : undefined}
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

  const topButton = secret && (
    <button type="button" className="quizTopButton" title={text('leaderboard')} aria-label={text('leaderboard') + ' ' + text('quizTopWindow')}
      onClick={() => { setShowTop(true); openPicker(topRef); }}>
      <IoTrophy aria-hidden="true" />
    </button>
  );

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
          <h1 ref={titleRef} className="quizzesPage__title">{text('quizModes')}</h1>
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
          className={`quizzesPage__show${compactBoard || swapBoard ? ' quizzesPage__show--compact' : ''}`}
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
            {narrow && topButton}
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
            {!narrow && topButton}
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

          {narrow ? playButton : <div className="quizzesPage__actions">{playButton}</div>}

          {(boardPicker || swapBoard) && (
            <>
              <button type="button" className={`quizzesPage__country${boardPicker ? '' : ' is-gone'}`} aria-haspopup="dialog"
                inert={!boardPicker || undefined} onClick={() => openPicker(pickerRef)}>
                {pickerFace}
              </button>
              <dialog ref={pickerRef} className="quizzesPage__picker" aria-label={pickerLabel} onClose={leavePicker}
                onCancel={(e) => { e.preventDefault(); closeDialog(e.currentTarget); }}
                onClick={(e) => { if (e.target === e.currentTarget) closeDialog(pickerRef.current); }}>
                <div>
                  <div className="quizzesPage__shead">
                    <span className="quizzesPage__sname">{pickerLabel}</span>
                    <button type="button" className="quizzesPage__close" aria-label={text('close')} onClick={() => closeDialog(pickerRef.current)}><IoClose /></button>
                  </div>
                  <div className="quizzesPage__choices">
                    {boardRegions.map((r) => (
                      <button type="button" key={r} aria-pressed={region === r} onClick={() => {
                        setRegion(r);
                        closeDialog(pickerRef.current);
                      }}>
                        {quiz.regions && <img src={flagSrc(r, 80)} alt="" />}
                        {regionName(r)}
                        {region === r && <IoCheckmark aria-hidden="true" />}
                      </button>
                    ))}
                  </div>
                  {showIslands && boardOptions}
                </div>
              </dialog>
            </>
          )}
          {/* The region choice; a mode without regions folds it shut and the
              stage above takes the room (an eased height, never a jump). */}
          {(!boardPicker || swapBoard) && <div className={`quizzesPage__option${boardPicker ? ' is-picker' : quiz.supportsRegion ? '' : ' is-folded'}`}>
            <div className={`quizzesPage__regions${quiz.supportsRegion && !boardPicker ? ' is-on' : ''}`} inert={!quiz.supportsRegion || boardPicker || undefined}>
              <div className="quizzesPage__chips">
                <div ref={trackRef} className="quizzesPage__track" role="group" aria-label={text('quizRegion')}>
                  <span className="quizzesPage__pill" style={pill ? { width: pill.w, height: pill.h, transform: `translate(${pill.x}px, ${pill.y}px)` } : { opacity: 0 }} aria-hidden="true" />
                  {regionButtons.slice(0, -2)}
                  <span className="quizzesPage__lastRegions">{regionButtons.slice(-2)}</span>
                </div>
              </div>
            </div>
          </div>}

          {!boardPicker && boardOptions}
        </section>
      </div>
      <SmallNationsDialog dialogRef={smallNationsRef} onClose={leavePicker} />
      {secret && <dialog ref={topRef} className="quizzesPage__partyEntry quizzesPage__friendsDialog quizTop" aria-labelledby="quiz-top-title"
        onClose={() => { setShowTop(false); setRows(null); leavePicker(); }}
        onClick={e => { if (e.target === e.currentTarget) topRef.current.close(); }}>
        <div>
          <header>
            <img className="quizTop__thumb" src={partyMapImage(null, mode, region)} alt="" />
            <div className="quizTop__title">
              <h2 id="quiz-top-title">{text('leaderboard')}</h2>
              <p>{name} ({regionName(region)}{showIslands && islands && ', ' + text('quizIslands')})</p>
            </div>
            <button type="button" aria-label={text('close')} onClick={() => topRef.current.close()}><IoClose /></button>
          </header>
          <p className="quizTop__window"><IoTimeOutline aria-hidden="true" />{text('quizTopWindow')}</p>
          {rows?.length ? <ol className="quizTop__list">
            {rows.map((row, i) => {
              const cells = <>
                <b className={i < 3 ? 'is-medal' : undefined}>{i + 1}</b>
                <span>{row.countryCode && <CountryFlag countryCode={row.countryCode} marginRight="0" />}<em>{row.username}</em></span>
                <strong>{quiz.race ? standingTime(lang, row.value, rows.map(r => ({ elapsedMs: r.value }))) : fmtBest(mode, row.value)}</strong>
              </>;
              const cls = 'quizTopRow' + (row.me ? ' is-me' : '');
              // A new tab keeps the hub and this board open; builds without
              // a profile page show plain rows.
              return <li key={i}>{NO_PROFILE_LINKS ? <div className={cls}>{cells}</div>
                : <a className={cls} href={`${navigate('/user')}?u=${encodeURIComponent(row.username)}`} target="_blank" rel="noopener noreferrer">{cells}</a>}</li>;
            })}
          </ol> : rows === null ? <div className="quizTop__list is-loading" role="status" aria-label={text('loading')}>
            {[0, 1, 2, 3, 4].map(i => <div key={i} className="quizTopRow"><b /><span /><strong /></div>)}
          </div> : rows === false ? <p className="quizTop__error" role="status">{text('quizTopError')}</p> : <div className="quizTop__empty" role="status">
            <span className="quizTop__cup"><IoTrophy aria-hidden="true" /></span>
            <h3>{text('quizTopEmpty')}</h3>
            <p>{text('quizTopEmptyHint')}</p>
            <button type="button" className="quizTop__play" disabled={busy} onClick={() => { play(mode); topRef.current.close(); }}>
              {text('quizPlay')}<IoPlay aria-hidden="true" />
            </button>
          </div>}
        </div>
      </dialog>}
      <dialog ref={friendsRef} className="quizzesPage__partyEntry quizzesPage__friendsDialog" aria-labelledby="quiz-party-title"
        onClose={leavePicker} onClick={(e) => { if (e.target === e.currentTarget) friendsRef.current.close(); }}>
        <div>
          <header>
            <h2 id="quiz-party-title">{text('quizPlayWithFriends')}</h2>
            <button type="button" aria-label={text('close')} onClick={() => friendsRef.current.close()}><IoClose /></button>
          </header>
          <button type="button" disabled={!partyEnabled} onClick={() => party(true)}>
            {text('createGame')}
          </button>
          <button type="button" disabled={!partyEnabled} onClick={() => party(false)}>
            {text('joinGame')}
          </button>
        </div>
      </dialog>
      {landing && <QuizAbout />}
    </div>
  );
}
