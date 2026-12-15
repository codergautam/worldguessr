/**
 * The quiz hub's layout, chosen from the window alone (pure, so the tests run
 * it without React Native). Three layouts, the web hub's own (styles/quiz.css
 * and SHEET_QUERY in components/quiz/QuizzesPage.js):
 *
 * - 'sheet': under 700 wide and not a short landscape window. The list is the
 *   page and the shown mode is a bottom sheet (web: "narrow").
 * - 'landscape': a phone on its side (landscape, under 521 tall, under 960
 *   wide). The rail and the panel side by side, everything compact (web:
 *   "landscape phones").
 * - 'columns': 700 wide and 521 tall or more, and a short window from 960
 *   wide. A slim rail and the panel as a column beside it (web: "wide,
 *   compact", and "a short, wide window" for its sizes). The app caps and centres the two-column layout.
 *
 * A phone on its side puts the question and board selector beside the
 * play actions. Other native layouts stack the same controls.
 */
import { GAME_HUD_MAX_FONT_MULT } from '../../styles/webType';

export type HubKind = 'sheet' | 'landscape' | 'columns';
export type Insets = { top: number; right: number; bottom: number; left: number };

// The top bar above the hub: the back button (44) under 8 of padding.
export const HUB_TOP_BAR = 52;
export const HUB_LANDSCAPE_TOP_BAR = 44;
export const HUB_SHORT_LANDSCAPE_H = 360;
// The two-column layout never grows past this; it is centred beyond it.
export const HUB_MAX_W = 1100;
// The phone list's width cap, and the sheet's (web: max-width 560px).
const LIST_MAX_W = 680;
const SHEET_MAX_W = 560;
// The sheet's side padding (web: padding 8px 18px).
const SHEET_PAD = 18;
// The panel's room outside its box for shadows (Play's, a flag's).
export const PANEL_BLEED = 16;
// The rail's padding above and below its rows, and a group head's height
// (index.tsx uses both, so the row fit counts what is drawn).
export const RAIL_PAD_V = 8;
export const GROUP_HEAD_H = 30;
const GROUP_HEAD_NEXT = 8;
// Rows share the rail's height in two columns (web: ROW_MAX, ROW_MIN). The
// app's floor is the touch minimum, not the web's 42.
const ROW_MAX = 96;
const ROW_MIN = 44;
const ROW_GAP = 8;
// The smallest touch target (iOS: 44pt).
export const TOUCH_MIN = 44;
// The close button's box; its circle is drawn 40 wide inside it (web).
export const CLOSE_BOX = 48;

export type HubLayout = {
  kind: HubKind;
  // ---- the page ----
  /** Extra side padding inside the safe area (two columns). */
  padL: number;
  padR: number;
  /** Space under the content: the home indicator, at least a margin. */
  padBottom: number;
  /** Height under the top bar, between the safe-area top and padBottom. */
  availH: number;
  /** The wash: full screen on the sheet, the rail's side otherwise. */
  washW: number | null;
  // ---- the rail ----
  /** The list's width: the rail in two columns, the page's list on the sheet. */
  railW: number;
  colGap: number;
  padH: number;
  title: number;
  railTop: number;
  railGap: number;
  /** Row height: a minimum on the sheet, the fitted height in two columns. */
  row: number;
  tile: number;
  name: number;
  nameFont: string;
  rowPadL: number;
  rowPadR: number;
  rowGap: number;
  rowRadius: number;
  /** The shown row's tile tips over (scale, degrees); its text moves right. */
  tipScale: number;
  tipDeg: number;
  nudge: number;
  /** The record ("Best" and the number) beside a row's name. */
  rowRecord: boolean;
  /** The shown row hands its record to the panel (two columns). */
  rowRecordAway: boolean;
  recordSize: number;
  // ---- the panel ----
  panelW: number;
  panelH: number;
  /** How far the panel's scroll reaches under it, for Play's shadow. */
  bleedB: number;
  sheetW: number;
  sheetH: number;
  sheetBottom: number;
  sheetPadL: number;
  sheetPadR: number;
  headH: number;
  gap: number;
  stageMin: number;
  /** The flag hand's smaller box and spread (web: the base rules). */
  previewCompact: boolean;
  ask: number;
  /** 0: no tagline (landscape phones). */
  lede: number;
  /** The space in the text block, and the tagline's and the regions' tops. */
  aboutGap: number;
  ledeTop: number;
  regionsTop: number;
  best: number;
  bestScore: number;
  /** The maximum beside the Best line's record. */
  bestMax: boolean;
  region: number;
  regionH: number;
  regionPad: number;
  regionSlop: number;
  /** The words wrap; otherwise one row that scrolls sideways. */
  regionsWrap: boolean;
  playPad: number;
  playText: number;
  playRadius: number;
  actionsGap: number;
  optionH: number;
  /** Small nations' extra touch room above and below its drawn height. */
  optionUp: number;
  optionDown: number;
};

const clamp = (lo: number, v: number, hi: number) => Math.min(hi, Math.max(lo, v));

// Small nations' box reaches 44 to touch. It may reach up only into the gap
// under Play, never over Play; the rest goes below it, where nothing is.
function optionTouch(optionH: number, actionsGap: number) {
  const extra = Math.max(0, TOUCH_MIN - optionH);
  const optionUp = Math.min(Math.ceil(extra / 2), actionsGap);
  return { optionUp, optionDown: extra - optionUp };
}

/** Which layout a window gets. Same thresholds as the web's media queries. */
export function hubKind(width: number, height: number): HubKind {
  // (orientation: landscape) and (max-height: 520px) and (max-width: 959px),
  // last in the CSS
  if (width > height && height < 521 && width < 960) return 'landscape';
  // (max-width: 699px) and (min-height: 521px), or portrait
  if (width < 700) return 'sheet';
  return 'columns';
}

/** The hub's sizes for a window. `rows` and `heads` count the list's rows and group heads. */
export function hubLayout({ width, height, insets, rows, heads = 0, fontScale = 1 }: {
  width: number;
  height: number;
  insets: Insets;
  rows: number;
  heads?: number;
  fontScale?: number;
}): HubLayout {
  const kind = hubKind(width, height);
  const innerW = Math.max(0, width - insets.left - insets.right);
  const sheetW = Math.min(width, SHEET_MAX_W);
  // A sheet as wide as the screen keeps clear of a side inset.
  const sheetSide = (width - sheetW) / 2;

  if (kind === 'sheet') {
    // Web's phone sizes: phones, short phones (max-height 700) and the large
    // phones and unfolded ones (600 to 699 wide).
    const big = width >= 600;
    const compact = width < 400;
    const short = height <= 700;
    const padH = big ? 40 : 16;
    const sheetH = Math.max(0, short ? height - insets.top - 56 : Math.min(height - insets.top - 64, 680));
    const regionH = 34;
    const optionH = 40;
    const actionsGap = 4;
    return {
      kind,
      padL: 0,
      padR: 0,
      padBottom: insets.bottom + 24,
      availH: Math.max(0, height - insets.top - HUB_TOP_BAR - insets.bottom),
      washW: null,
      railW: Math.max(0, Math.min(LIST_MAX_W, innerW) - 2 * padH),
      colGap: 0,
      padH,
      title: big ? 72 : short ? 44 : 56,
      railTop: Math.min(130, Math.max(10, Math.round(height * 0.2) - 100)),
      railGap: 12,
      row: Math.min(104, Math.max(82, Math.round(height * 0.12))),
      tile: big ? 60 : short ? 54 : 62,
      name: big ? 30 : short ? 23 : 24,
      nameFont: 'Lexend-SemiBold',
      rowPadL: compact ? 0 : 12,
      rowPadR: compact ? 0 : 10,
      rowGap: compact ? 8 : 14,
      rowRadius: 16,
      tipScale: 1,
      tipDeg: 0,
      nudge: 0,
      rowRecord: true,
      rowRecordAway: false,
      recordSize: 15,
      panelW: Math.max(0, sheetW - 2 * SHEET_PAD),
      panelH: sheetH,
      bleedB: 0,
      sheetW,
      sheetH,
      sheetBottom: (short ? 24 : 32) + insets.bottom,
      sheetPadL: SHEET_PAD + Math.max(0, insets.left - sheetSide),
      sheetPadR: SHEET_PAD + Math.max(0, insets.right - sheetSide),
      headH: short ? 36 : 40,
      gap: short ? 10 : 12,
      // the preview gives up its height first where room is short
      stageMin: short || fontScale > 1 ? 0 : 120,
      previewCompact: false,
      // web: clamp(30px, 8.8vw, 40px)
      ask: short ? 28 : clamp(30, width * 0.088, 40),
      lede: short ? 15 : 16,
      aboutGap: 8,
      ledeTop: -6,
      // web: close under the friends line (narrow rules)
      regionsTop: -4,
      best: 16,
      bestScore: 21,
      bestMax: true,
      // small phones: the regions still fit two rows (web: max-width 375px)
      region: width <= 340 ? 13 : 14,
      regionH,
      regionPad: width <= 340 ? 6 : 8,
      // only the outer rows can use it: wrapped rows touch
      regionSlop: Math.ceil((TOUCH_MIN - regionH) / 2),
      regionsWrap: true,
      playPad: short ? 12 : 16,
      playText: short ? 21 : 24,
      playRadius: 18,
      actionsGap,
      optionH,
      ...optionTouch(optionH, actionsGap),
    };
  }

  const landscape = kind === 'landscape';
  const compactRail = landscape && height < HUB_SHORT_LANDSCAPE_H;
  // A window from 960 wide but under 521 tall (web: "a short, wide window").
  const shortWide = !landscape && height < 521;
  // web: the compact column's short block (max-height 700px)
  const shortCol = !landscape && height <= 700;
  // web: min-width 700px and min-height 781px, more air in the text block
  const tall = !landscape && height >= 781;
  // web: padding max(20px, safe area) on a phone on its side, 5vw otherwise
  const side = landscape ? 20 : Math.round(width * 0.05);
  const padL = Math.max(0, side - insets.left);
  const padR = Math.max(0, side - insets.right);
  const padBottom = landscape || shortWide ? Math.max(insets.bottom, 12) : Math.max(insets.bottom, 24);
  const availH = Math.max(0, height - insets.top - (landscape ? HUB_LANDSCAPE_TOP_BAR : HUB_TOP_BAR) - padBottom);
  const bodyW = Math.max(0, Math.min(HUB_MAX_W, innerW - padL - padR));
  const colGap = landscape ? 20 : clamp(28, width * 0.04, 80);
  // Clamp the rail so the question and both actions fit beside it in landscape.
  const railW = Math.max(0, Math.min(landscape ? clamp(168, width * 0.34, 292) : clamp(240, width * 0.3, 300), (bodyW - colGap) / 2));
  const panelW = Math.max(0, bodyW - railW - colGap);
  // web: calc(100vh - 66px) on its side and on a short, wide window;
  // min(720px, 100vh - 124px), at least 440, or 100vh - 92px on a short
  // screen. Never taller than the room.
  const want = landscape || shortWide ? availH : height <= 780 ? height - 92 : Math.max(440, Math.min(720, height - 124));
  const panelH = Math.max(0, Math.min(availH, want));
  // web: clamp(64px, 7vw, 108px); here from the rail, so a slim rail holds it
  const title = compactRail ? 32 : landscape ? 40 : shortWide ? 48 : clamp(64, railW * 0.24, 72);
  const railGap = compactRail ? 2 : landscape ? 6 : 24;
  // The rows share what the rail's padding, the title (at its text scale),
  // the group heads and the gaps leave.
  const titleH = title * Math.min(Math.max(1, fontScale), GAME_HUD_MAX_FONT_MULT);
  const headsH = heads * (GROUP_HEAD_H + ROW_GAP) + Math.max(0, heads - 1) * GROUP_HEAD_NEXT;
  const fit = (availH - (compactRail ? 0 : 2 * RAIL_PAD_V) - titleH - railGap - headsH - Math.max(0, rows - 1) * (compactRail ? 2 : ROW_GAP)) / Math.max(1, rows);
  const row = Math.floor(clamp(ROW_MIN, fit, ROW_MAX));
  const tile = Math.round(row * (landscape ? 0.56 : 0.46));
  const name = Math.max(18, Math.min(36, railW * 0.1, row * 0.42, (railW - tile * 1.34 - 50) / 6.6));
  const regionH = 34;
  const optionH = landscape ? 30 : shortWide ? 36 : 40;
  const actionsGap = landscape ? 2 : 4;
  return {
    kind,
    padL,
    padR,
    padBottom,
    availH,
    washW: Math.min(width, Math.max(width * 0.44, landscape ? 560 : 400)),
    railW,
    colGap,
    padH: 0,
    title,
    railTop: 0,
    railGap,
    row,
    tile,
    name,
    nameFont: 'Lexend-Medium',
    rowPadL: landscape ? 10 : 14,
    rowPadR: landscape ? 12 : 14,
    rowGap: Math.round(tile * 0.34),
    rowRadius: 18,
    tipScale: 1.08,
    tipDeg: -4,
    nudge: 6,
    // web: no record in the rows of a phone on its side, nor in a slim rail
    // (@container (max-width: 280px)); the panel shows it
    rowRecord: !landscape && railW > 280,
    rowRecordAway: true,
    recordSize: 13,
    panelW,
    panelH,
    // the scroll reaches under the panel only where it stays off the home
    // indicator
    bleedB: Math.max(0, Math.min(PANEL_BLEED, padBottom - insets.bottom)),
    sheetW,
    sheetH: 0,
    sheetBottom: 0,
    sheetPadL: SHEET_PAD,
    sheetPadR: SHEET_PAD,
    headH: 0,
    gap: landscape || shortWide ? 10 : 12,
    // a short window gives up preview height first (web: the short blocks)
    stageMin: landscape || shortCol || fontScale > 1 ? 0 : 120,
    previewCompact: landscape,
    ask: landscape && width <= 640 ? 24 : landscape || shortCol ? 28 : 40,
    lede: landscape ? 0 : shortCol ? 15 : 16,
    aboutGap: tall ? 16 : 8,
    ledeTop: tall ? 4 : -6,
    // web: close under the friends line where the panel is a column
    regionsTop: landscape ? 0 : -4,
    best: landscape ? 13 : 16,
    bestScore: landscape ? 17 : 21,
    // web: the question's column is narrow on a phone on its side
    bestMax: !landscape,
    region: 14,
    regionH,
    regionPad: landscape ? 10 : 8,
    regionSlop: Math.ceil((TOUCH_MIN - regionH) / 2),
    // web: one row to swipe on a phone on its side; a second row would cost
    // the carousel its height
    regionsWrap: !landscape,
    playPad: landscape ? 9 : shortCol ? 12 : 16,
    // web: 1.3rem on a short window
    playText: landscape ? 18 : shortCol ? 20.8 : 24,
    playRadius: landscape ? 12 : 16,
    actionsGap,
    optionH,
    ...optionTouch(optionH, actionsGap),
  };
}
