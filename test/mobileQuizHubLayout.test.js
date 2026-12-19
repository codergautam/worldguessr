import { describe, it, expect } from 'vitest';
import {
  hubKind, hubLayout, TOUCH_MIN, HUB_TOP_BAR, HUB_LANDSCAPE_TOP_BAR, HUB_SHORT_LANDSCAPE_H,
  HUB_MAX_W, PANEL_BLEED, RAIL_PAD_V, CLOSE_BOX,
} from '../mobile/src/components/quiz/hubLayout.ts';

const NO_INSETS = { top: 0, right: 0, bottom: 0, left: 0 };
// Typical safe areas: a notched phone upright and on its side, a tablet.
const PHONE_UP = { top: 47, right: 0, bottom: 34, left: 0 };
const PHONE_SIDE = { top: 0, right: 47, bottom: 21, left: 47 };
const TABLET = { top: 24, right: 0, bottom: 20, left: 0 };
const SE = { top: 20, right: 0, bottom: 0, left: 0 };
const insetsFor = (w, h) => (Math.min(w, h) >= 600 ? TABLET : w > h ? PHONE_SIDE : PHONE_UP);
// The title's text grows with the system text size up to this (index.tsx).
const TEXT_MAX = 1.3;

const DEVICES = [
  [320, 568, 'sheet'],
  [360, 640, 'sheet'],
  [375, 812, 'sheet'],
  [430, 932, 'sheet'],
  [568, 320, 'landscape'],
  [667, 375, 'landscape'],
  [844, 390, 'landscape'],
  [932, 430, 'landscape'],
  [600, 960, 'sheet'],
  [768, 1024, 'columns'],
  [820, 1180, 'columns'],
  [1024, 768, 'columns'],
  [1194, 834, 'columns'],
  [1366, 1024, 'columns'],
  [507, 900, 'sheet'],
  [639, 900, 'sheet'],
  // a large Android phone on its side: the web's "short, wide window"
  [998, 448, 'columns'],
];

// A lower bound for the panel's content under the stage, worked from the
// sizes the page draws (index.tsx) for the first mode in English with a best,
// Island nations, and both Play actions shown. What is left of the frame is
// the most the stage can get.
const WORDS = ['World', 'Africa', 'Asia', 'Europe', 'North America', 'South America', 'Oceania'];
function stageRoom(L, fontScale, w, h) {
  const s = Math.min(fontScale, TEXT_MAX);
  const landscape = L.kind === 'landscape';
  const compactBoard = w < 400 || (L.kind === 'sheet' && h <= 700) || landscape;
  const questionW = landscape ? L.panelW - Math.min(177, L.panelW * 0.53) - 12 : L.panelW;
  const lines = (chars, em, size) => Math.max(1, Math.ceil((chars * em * size * s) / questionW));
  const ask = lines(18, 0.42, L.ask) * L.ask * 1.06 * s;
  const lede = L.lede ? lines(42, 0.55, L.lede) * L.lede * 1.45 * s + L.ledeTop + L.aboutGap : 0;
  const best = L.bestScore * 1.3 * s + L.aboutGap;
  let regionRows = 1;
  let x = 0;
  if (L.regionsWrap) {
    for (const w of WORDS) {
      const ww = w.length * 0.58 * L.region * s + 2 * L.regionPad;
      if (x > 0 && x + ww > L.panelW + L.regionPad) {
        regionRows += 1;
        x = 0;
      }
      x += ww;
    }
  }
  const regions = compactBoard ? 44 : L.regionsTop + regionRows * L.regionH;
  const play = 2 * L.playPad + L.playText * 1.2 * s + 3;
  const playActions = play + 4 + 48;
  const islandSlot = compactBoard ? 0 : L.actionsGap + L.optionH;
  const pad = L.kind === 'sheet' ? L.sheetBottom : PANEL_BLEED;
  const question = ask + lede + best;
  const content = pad + (landscape ? L.gap + Math.max(question + regions + 2, playActions)
    : 3 * L.gap + question + regions + playActions + islandSlot);
  // the sheet's head: padding 8, the grab 5 (less 2), the gap, the head row
  const frame = L.kind === 'sheet' ? L.sheetH - (8 + 5 - 2 + 2 * L.gap + Math.max(L.headH, 40)) : L.panelH + L.bleedB;
  return frame - content;
}

describe('the quiz hub layout', () => {
  it('uses the web thresholds at their edges', () => {
    // width: 699 is a phone, 700 is two columns
    expect(hubKind(699, 900)).toBe('sheet');
    expect(hubKind(700, 900)).toBe('columns');
    // height of a window on its side: 520 is a landscape phone, 521 is not
    expect(hubKind(800, 520)).toBe('landscape');
    expect(hubKind(800, 521)).toBe('columns');
    expect(hubKind(600, 520)).toBe('landscape');
    expect(hubKind(690, 521)).toBe('sheet');
    // width of a short window: up to 959 is a phone on its side, from 960 not
    expect(hubKind(959, 520)).toBe('landscape');
    expect(hubKind(960, 520)).toBe('columns');
    // portrait: never the landscape layout, however short
    expect(hubKind(500, 500)).toBe('sheet');
    expect(hubKind(480, 510)).toBe('sheet');
    expect(hubKind(700, 700)).toBe('columns');
    expect(hubKind(701, 700)).toBe('columns');
    // a landscape window under 700 wide but taller than 520 keeps the sheet
    expect(hubKind(699, 600)).toBe('sheet');
  });

  it('shrinks the compact column at the web edges', () => {
    // up to 700 tall: the short block (question 28, line 15, Play 12 / 1.3rem)
    const short = hubLayout({ width: 1024, height: 700, insets: TABLET, rows: 3 });
    expect(short).toMatchObject({ ask: 28, lede: 15, playPad: 12, playText: 20.8, stageMin: 0 });
    const tallish = hubLayout({ width: 1024, height: 701, insets: TABLET, rows: 3 });
    expect(tallish).toMatchObject({ ask: 40, lede: 16, playPad: 16, playText: 24, stageMin: 120 });
    // from 781 tall: more air in the text block
    expect(hubLayout({ width: 1024, height: 780, insets: TABLET, rows: 3 })).toMatchObject({ aboutGap: 8, ledeTop: -6, regionsTop: -4 });
    expect(hubLayout({ width: 1024, height: 781, insets: TABLET, rows: 3 })).toMatchObject({ aboutGap: 16, ledeTop: 4, regionsTop: -4 });
    // a slim rail (280 or less) leaves the record to the panel
    expect(hubLayout({ width: 933, height: 1000, insets: NO_INSETS, rows: 3 }).railW).toBeCloseTo(279.9);
    expect(hubLayout({ width: 933, height: 1000, insets: NO_INSETS, rows: 3 }).rowRecord).toBe(false);
    expect(hubLayout({ width: 940, height: 1000, insets: NO_INSETS, rows: 3 }).railW).toBe(282);
    expect(hubLayout({ width: 940, height: 1000, insets: NO_INSETS, rows: 3 }).rowRecord).toBe(true);
    // a short, wide window: the wide sizes, a little tighter
    expect(hubLayout({ width: 998, height: 448, insets: PHONE_SIDE, rows: 3 })).toMatchObject({
      kind: 'columns', title: 48, optionH: 36, gap: 10, lede: 15, rowRecord: true, regionsWrap: true, bestMax: true,
    });
  });

  it.each(DEVICES)('lays out %ix%i as %s', (w, h, kind) => {
    expect(hubKind(w, h)).toBe(kind);
    expect(hubLayout({ width: w, height: h, insets: insetsFor(w, h), rows: 3 }).kind).toBe(kind);
  });

  it.each(DEVICES)('fits what it draws on %ix%i', (w, h) => {
    for (const insets of [NO_INSETS, insetsFor(w, h)]) {
      for (const fontScale of [1, 1.3]) {
        const L = hubLayout({ width: w, height: h, insets, rows: 3, fontScale });
        for (const [k, v] of Object.entries(L)) {
          if (typeof v === 'number' && !['ledeTop', 'regionsTop', 'tipDeg'].includes(k)) expect(v, k).toBeGreaterThanOrEqual(0);
        }
        const innerW = w - insets.left - insets.right;
        if (L.kind === 'sheet') {
          expect(L.railW + 2 * L.padH).toBeLessThanOrEqual(innerW);
          expect(L.sheetW).toBeLessThanOrEqual(w);
          expect(L.sheetH).toBeLessThanOrEqual(h - insets.top);
          expect(L.panelW + L.sheetPadL + L.sheetPadR).toBeLessThanOrEqual(L.sheetW + 0.001);
        } else {
          expect(L.padL + L.railW + L.colGap + L.panelW + L.padR).toBeLessThanOrEqual(innerW + 0.001);
          expect(L.padBottom).toBeGreaterThanOrEqual(insets.bottom);
          // the panel's scroll never reaches into the home indicator
          expect(L.padBottom - L.bleedB).toBeGreaterThanOrEqual(insets.bottom);
          // the panel keeps a real share of the width
          expect(L.panelW).toBeGreaterThanOrEqual(L.railW * 0.9);
          // the rail as drawn: its padding, the title at its text size, the
          // gap and the rows fit its height, unless the rows are at the floor
          // (then the rail scrolls)
          const compactRail = L.kind === 'landscape' && h < HUB_SHORT_LANDSCAPE_H;
          const rail = (compactRail ? 0 : 2 * RAIL_PAD_V) + L.title * Math.min(fontScale, TEXT_MAX) + L.railGap
            + 3 * L.row + 2 * (compactRail ? 2 : 8);
          if (L.row > TOUCH_MIN) expect(rail, 'rail').toBeLessThanOrEqual(L.availH + 0.001);
        }
        // touch targets, as drawn boxes
        expect(L.row, 'row').toBeGreaterThanOrEqual(TOUCH_MIN);
        expect(CLOSE_BOX, 'close').toBeGreaterThanOrEqual(TOUCH_MIN);
        expect(L.optionH + L.optionUp + L.optionDown, 'option').toBeGreaterThanOrEqual(TOUCH_MIN);
        // the option's box never reaches over Play
        expect(L.optionUp, 'option over Play').toBeLessThanOrEqual(L.actionsGap);
        // one row of words gets its full touch room; wrapped rows touch, so
        // each keeps its whole row and only the outer rows get more
        expect(L.regionH, 'region').toBeGreaterThanOrEqual(34);
        if (!L.regionsWrap) expect(L.regionH + 2 * L.regionSlop, 'region row').toBeGreaterThanOrEqual(TOUCH_MIN);
        // larger text: the preview gives way first
        if (fontScale > 1) expect(L.stageMin).toBe(0);
      }
    }
  });

  // The preview is what gives way. Worked from the drawn sizes: where the
  // panel keeps a real stage, and the one window where it must scroll.
  it.each(DEVICES)('leaves the preview its room on %ix%i', (w, h) => {
    // the smallest phone is an SE: a status bar and no home indicator
    const insets = w === 320 ? SE : insetsFor(w, h);
    const room = stageRoom(hubLayout({ width: w, height: h, insets, rows: 3 }), 1, w, h);
    // On the smallest sheet and the short wide stack, the controls can take
    // most of the space. Keep a stage in the remaining tested windows.
    expect(room).toBeGreaterThanOrEqual(w === 320 || (w >= 960 && h <= 520) ? 0 : 20);
  });

  it('gives up the preview on the smallest phones at 1.3x text', () => {
    for (const [w, h] of [[320, 568], [568, 320]]) {
      const insets = w === 320 ? SE : PHONE_SIDE;
      const L = hubLayout({ width: w, height: h, insets, rows: 3, fontScale: 1.3 });
      const defaultSize = hubLayout({ width: w, height: h, insets, rows: 3 });
      // Larger text reduces preview space while the layout can scroll to Play.
      expect(stageRoom(L, 1.3, w, h)).toBeLessThan(stageRoom(defaultSize, 1, w, h));
      expect(L.stageMin).toBe(0);
    }
  });

  it('sizes the four phone rows to the window height', () => {
    const L = hubLayout({ width: 375, height: 812, insets: PHONE_UP, rows: 4 });
    expect(L).toMatchObject({
      padH: 16, title: 56, railGap: 12, row: 97, tile: 62, name: 24, gap: 12, lede: 16, region: 14,
      playPad: 16, playText: 24, sheetH: 680, headH: 40, stageMin: 120, regionH: 34, optionH: 40,
      rowRecord: true, rowRecordAway: false,
      aboutGap: 8, ledeTop: -6, regionsTop: -4, regionsWrap: true, bestMax: true, previewCompact: false,
      rowRadius: 16, tipScale: 1, tipDeg: 0, nudge: 0, nameFont: 'Lexend-SemiBold',
    });
    expect(L.ask).toBeCloseTo(33);
    const S = hubLayout({ width: 320, height: 568, insets: { ...PHONE_UP, top: 20, bottom: 0 }, rows: 4 });
    expect(S).toMatchObject({ title: 44, row: 82, tile: 54, name: 23, gap: 10, ask: 28, lede: 15, playPad: 12, playText: 21, sheetH: 492, headH: 36, stageMin: 0 });
    const big = hubLayout({ width: 600, height: 960, insets: TABLET, rows: 4 });
    expect(big).toMatchObject({ padH: 40, title: 72, row: 104, tile: 60, name: 30 });
    expect([S.sheetBottom, L.sheetBottom, big.sheetBottom]).toEqual([24, 32 + PHONE_UP.bottom, 32 + TABLET.bottom]);
    expect([S.railTop, L.railTop, big.railTop]).toEqual([14, 62, 92]);
    for (const layout of [S, L, big]) {
      expect(4 * layout.row + layout.title + layout.railGap + layout.railTop + 24).toBeLessThanOrEqual(layout.availH);
    }
    // a large phone's list has room for the maximum beside a record (web: over 400 wide)
    expect(big.railW).toBeGreaterThan(400);
    expect(L.railW).toBeLessThanOrEqual(400);
  });

  it('gives a phone on its side the web compact panel', () => {
    const L = hubLayout({ width: 844, height: 390, insets: PHONE_SIDE, rows: 3 });
    expect(L).toMatchObject({
      kind: 'landscape', lede: 0, ask: 28, regionH: 34, region: 14, playPad: 9, playText: 18, playRadius: 12,
      actionsGap: 2, optionH: 30, rowRecord: false, stageMin: 0, regionsWrap: false, bestMax: false, previewCompact: true,
    });
    // the option's extra room goes below it, not over Play
    expect(L.optionUp).toBe(2);
    expect(L.optionDown).toBe(12);
    // The rail takes 34% at these widths and the notch takes the side padding.
    expect(L.railW).toBeCloseTo(844 * 0.34);
    expect(L.colGap).toBe(20);
    expect(L.padL).toBe(0);
    expect(L.panelW).toBeCloseTo(750 - 844 * 0.34 - 20);
    expect(L.availH).toBe(390 - HUB_LANDSCAPE_TOP_BAR - 21);
    // the home indicator takes all of the bottom padding: no bleed under the panel
    expect(L.bleedB).toBe(0);
    const insets = { left: 30, right: 0, top: 24, bottom: 24 };
    const S = hubLayout({ width: 568, height: 320, insets, rows: 4 });
    expect(S.railW).toBeCloseTo(568 * 0.34);
    expect(S.padL).toBe(0);
    expect(S.panelW).toBeCloseTo(568 - insets.left - S.padR - S.railW - S.colGap);
    expect(S.ask).toBe(24);
    expect(S.title + S.railGap + 4 * S.row + 3 * 2).toBeLessThanOrEqual(S.availH);
  });

  it('keeps the panel the same through a tablet rotation', () => {
    // These stay the same turned either way. The rail follows the web's
    // clamp(240px, 30vw, 300px), so a tablet under 1000 wide gets a slimmer
    // rail (and title, rows, record) upright than on its side, and a side
    // under 781 tall less air in the text block, as on the web.
    const panelKeys = ['ask', 'lede', 'region', 'regionH', 'playPad', 'playText', 'optionH', 'gap', 'stageMin'];
    for (const [w, h] of [[768, 1024], [820, 1180], [1024, 1366]]) {
      const up = hubLayout({ width: w, height: h, insets: TABLET, rows: 3 });
      const side = hubLayout({ width: h, height: w, insets: TABLET, rows: 3 });
      expect(up.kind).toBe('columns');
      expect(side.kind).toBe('columns');
      for (const k of panelKeys) expect(side[k], `${w}x${h} ${k}`).toBe(up[k]);
    }
    // the largest iPad keeps the rail too: both ways it is at its cap
    const up = hubLayout({ width: 1024, height: 1366, insets: TABLET, rows: 3 });
    const side = hubLayout({ width: 1366, height: 1024, insets: TABLET, rows: 3 });
    for (const k of ['railW', 'row', 'tile', 'name', 'title']) expect(side[k], k).toBe(up[k]);
    expect(hubLayout({ width: 768, height: 1024, insets: TABLET, rows: 3 }).railW).toBe(240);
    expect(side.railW).toBe(300);
    expect(side.railW + side.colGap + side.panelW).toBeCloseTo(HUB_MAX_W);
    // panel height: min(720px, 100vh - 124px), or 100vh - 92px on a short screen
    expect(up.panelH).toBe(720);
    expect(hubLayout({ width: 1024, height: 768, insets: TABLET, rows: 3 }).panelH).toBe(768 - 24 - HUB_TOP_BAR - 24);
  });

  it('fits the rows to the rail and scrolls past the floor', () => {
    expect(hubLayout({ width: 1024, height: 768, insets: TABLET, rows: 3 }).row).toBe(96);
    const many = hubLayout({ width: 844, height: 390, insets: PHONE_SIDE, rows: 12, heads: 3 });
    expect(many.row).toBe(TOUCH_MIN);
    const few = hubLayout({ width: 844, height: 390, insets: PHONE_SIDE, rows: 3 });
    expect(few.row).toBeGreaterThan(TOUCH_MIN);
    expect(few.row).toBeLessThanOrEqual(96);
    // larger text makes the title taller, so the rows get shorter
    expect(hubLayout({ width: 844, height: 390, insets: PHONE_SIDE, rows: 3, fontScale: 1.3 }).row).toBeLessThan(few.row);
  });
});
