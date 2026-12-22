import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';
import { sheetDismissal, regionsOf, quizOf, QUIZ_IDS } from '../shared/modes/client.js';
import { OUTBOUND, INBOUND } from '../shared/embed/protocol.js';

const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');

describe('the mobile quiz hub', () => {
  it('keeps the leaderboard trophy out of the question and personal best rows', () => {
    const hub = read('mobile/app/quiz/index.tsx');
    const question = hub.slice(hub.indexOf('const panelQuestion ='), hub.indexOf('const panelRegions ='));
    expect(question).not.toMatch(/leaderboard|setShowTop|topButton/);
    expect(hub).toMatch(/<HubPreview [^>]+\/>\s*\{!sheet && topButton\}/);
    expect(hub).toMatch(/styles\.sheetName[^>]+>\s*\{t\(MODE_LABEL_KEYS\[mode\]\)\}\s*<\/Text>\s*\{topButton\}/);
    expect(hub).toMatch(/onPress=\{\(\) => setShowTop\(true\)\}>\s*<Ionicons name="trophy"/);
  });

  it('carries swipe velocity into the exit and spends less time on shorter exits', () => {
    const { duration, curve } = sheetDismissal(504, 1.2);
    expect(504 / duration * curve[1] / curve[0]).toBeCloseTo(1.2);
    expect(sheetDismissal(180, 1.2).duration).toBeLessThan(duration);
    expect(sheetDismissal(504, 3).duration).toBeLessThan(duration);
    expect(sheetDismissal(504, 0).curve[1]).toBeGreaterThan(0);
    expect(sheetDismissal(-10, 2).duration).toBe(0);
  });

  // A new mode needs mobile code only when its stimulus kind is new.
  it('has a renderer for every enabled mode\'s stimulus kind', () => {
    const src = read('mobile/src/components/quiz/hubTiles.tsx');
    const views = /const VIEWS[^=]*=\s*\{([\s\S]*?)\n\};/.exec(src)[1];
    const kinds = [...views.matchAll(/^\s*(\w+):\s*\{/gm)].map((m) => m[1]);
    for (const id of QUIZ_IDS) expect(kinds, id).toContain(quizOf(id).stimulus);
  });

  it('keeps overlapping flag markers anchored to the map during a fade', () => {
    const css = read('styles/quiz.css');
    expect(css).toMatch(/\.mf-quiz \.wg-globe-marker\s*\{\s*position: absolute;/);
  });

  it('fills the screen on Android WebViews that ignore CSS inset', () => {
    const page = read('mobile/src/generated/quizEmbedHtml.ts');
    for (const name of ['wg-quiz-stage', 'mf-quiz', 'mf-globe', 'mf-globe__map', 'wg-globe__canvases']) {
      const rule = page.split(`.${name}{`).map(part => part.split('}', 1)[0]).find(css => css.startsWith('position:'));
      for (const edge of ['top', 'right', 'bottom', 'left']) expect(rule, name).toContain(`${edge}:0`);
    }
  });

  it('ships every selectable map in the native embed as a separate data block', () => {
    const page = read('mobile/src/generated/quizEmbedHtml.ts');
    const maps = JSON.parse(page.match(/export const QUIZ_MAPS: .*? = (.*);/)[1]);
    for (const key of ['countries', 'shapes', ...regionsOf('states')]) {
      const file = key.length === 2 ? 'states/' + key.toLowerCase() : key;
      const data = maps[key].match(/^<script type="application\/json" id="map-([^"]+)">([\s\S]*)<\/script>$/);
      expect(data[1]).toBe(key);
      expect(data[2]).toBe(read(`public/modes/${file}.json`).replaceAll('<', '\\u003c'));
    }
  });

  // One panel for the sheet and the two-column layouts, laid out by hubLayout.
  it('writes the shown mode\'s panel once and takes its layout from hubLayout', () => {
    const src = read('mobile/app/quiz/index.tsx');
    expect(src).toContain('hubLayout(');
    expect(src.match(/const panel = /g)).toHaveLength(1);
    expect(src.match(/\{panel\}/g)).toHaveLength(2);
    expect(src).not.toMatch(/height > width/);
  });

  // The sheet's offset is read from how far it is shut in every render, so a
  // new window size never shows a shut sheet or its scrim for a frame.
  it('drives the sheet by its progress, never by an offset reset after a resize', () => {
    const src = read('mobile/app/quiz/index.tsx');
    expect(src).toMatch(/translateY: sheetP\.interpolate\(\{ inputRange: \[0, 1\], outputRange: \[0, closedY\]/);
    expect(src).not.toMatch(/sheetY|wasOpen/);
  });

  it('matches the web panel and row entrance timings and uses the shared launch duration', () => {
    const hub = read('mobile/app/quiz/index.tsx');
    const css = read('styles/quiz.css');
    const [, duration, delay] = css.match(/quizHubCardIn ([\d.]+)s var\(--qh-ease-card\) ([\d.]+)s/);
    const [, row] = css.match(/quizHubSlideIn (\d+)ms/);
    expect(hub).toContain(`duration: ${duration * 1000}, delay: ${delay * 1000}, easing: EASE_CARD`);
    expect(hub).toContain(`ms: ${row}, delay, easing: EASE_LIST`);
    expect(hub).toMatch(/Animated\.timing\(launch, .*duration: HUB_LAUNCH_MS, .*useNativeDriver: true/);
  });

  it('keeps region selection on the native driver without folding the World option on continents', () => {
    const hub = read('mobile/app/quiz/index.tsx');
    const moves = hub.match(/Animated\.timing\(rule\.\w+, .*/g);
    expect(moves).toHaveLength(3);
    for (const move of moves) expect(move).toContain('useNativeDriver: true');
    expect(hub).toContain("const keepIslandSpace = islandOption(mode, 'all')");
    expect(hub).toMatch(/Animated\.timing\(islandsSlot, \{ toValue: keepIslandSpace/);
  });

  it('keeps party entry visible to guests on both server versions', () => {
    const hub = read('mobile/app/quiz/index.tsx');
    const actions = hub.slice(hub.indexOf('const playActions ='), hub.indexOf('const panelQuestion ='));
    expect(actions).toContain('quizPlayWithFriends');
    expect(actions).not.toMatch(/partyQuizVersion|partyEnabled|verified|secret/);
    expect(hub).toContain("state.requestQuizCreate(friendsBoard)");
    expect(hub).toContain("t('quizStreetView')");
    expect(hub).toContain("router.push('/party/create')");
    expect(hub).toContain("pathname: '/party/join'");
  });

  it('disables the iOS selection loupe in the shared quiz WebView', () => {
    expect(read('mobile/src/components/quiz/QuizWebView.tsx')).toContain('textInteractionEnabled={false}');
  });

  it('the run screen and the page speak the same messages', () => {
    const host = read('mobile/src/components/quiz/QuizWebView.tsx');
    const page = read('embed/quizEntry.jsx');
    expect(page).toMatch(/renderResults=\{result => <QuizResults/);
    for (const k of ['QUIZ_BEST', 'QUIZ_RUN', 'QUIZ_RETRY_PREVIEW', 'QUIZ_CLAIM', 'QUIZ_RUN_END', 'QUIZ_SHARE', 'QUIZ_PLAY_AGAIN', 'QUIZ_EXIT']) {
      expect(OUTBOUND[k], k).toBeTruthy();
      expect(host, k).toContain(`OUTBOUND.${k}`);
      expect(page, k).toContain(`OUTBOUND.${k}`);
    }
    expect(INBOUND.QUIZ_RESUME).toBeTruthy();
    expect(host).toContain('INBOUND.QUIZ_RESUME');
    expect(page).toContain('INBOUND.QUIZ_RESUME');
  });
});
