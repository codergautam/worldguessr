import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';
import { quizOf, QUIZ_IDS } from '../shared/modes/client.js';
import { OUTBOUND, INBOUND } from '../shared/embed/protocol.js';

const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');

describe('the mobile quiz hub', () => {
  // A new mode needs mobile code only when its stimulus kind is new.
  it('has a renderer for every enabled mode\'s stimulus kind', () => {
    const src = read('mobile/src/components/quiz/hubTiles.tsx');
    const views = /const VIEWS[^=]*=\s*\{([\s\S]*?)\n\};/.exec(src)[1];
    const kinds = [...views.matchAll(/^\s*(\w+):\s*\{/gm)].map((m) => m[1]);
    for (const id of QUIZ_IDS) expect(kinds, id).toContain(quizOf(id).stimulus);
  });

  it('the run screen and the page speak the same messages', () => {
    const host = read('mobile/src/components/quiz/QuizWebView.tsx');
    const page = read('embed/quizEntry.jsx');
    for (const k of ['QUIZ_BEST', 'QUIZ_RUN', 'QUIZ_RUN_END', 'QUIZ_PLAY_AGAIN', 'QUIZ_EXIT']) {
      expect(OUTBOUND[k], k).toBeTruthy();
      expect(host, k).toContain(`OUTBOUND.${k}`);
      expect(page, k).toContain(`OUTBOUND.${k}`);
    }
    expect(INBOUND.QUIZ_RESUME).toBeTruthy();
    expect(host).toContain('INBOUND.QUIZ_RESUME');
    expect(page).toContain('INBOUND.QUIZ_RESUME');
  });
});
