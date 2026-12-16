# Quiz globe harness

Runs the real quiz page (`embed/quizEntry.jsx`, built by `embed/build.mjs quiz`)
in headless Chromium and compares two builds of it: **stock** (MapLibre as
shipped) and **engine** (`QUIZ_GLOBE=wg`, `maplibre-gl` aliased to
`lib/quizGlobe/index.js`). Node + Playwright scripts, not part of vitest.
Playwright is the preinstalled copy found through `NODE_PATH`
(`lib/pw.mjs`). Run everything from the repo root.

## 1. Build

```sh
node test/quizGlobe/build.mjs            # stock and engine
node test/quizGlobe/build.mjs stock      # one
```

Runs the real `embed/build.mjs quiz` with an fs redirect (`lib/redirect.mjs`),
so the bundle lands in `test/quizGlobe/out/<variant>/quizEmbedHtml.ts` and the
committed `mobile/src/generated/quizEmbedHtml.ts` is never written. Rebuild
after changing `lib/quizGlobe` or the kit. `out/` is gitignored.

Every script below compares `--a` against `--b`. Defaults: `stock` vs `engine`
when the engine build exists, else `stock` vs `stock` (the harness's own
determinism check). Results go to `test/quizGlobe/out/results/`.

## 2. Page loader (`lib/page.mjs`)

```js
import { chromium, CHROMIUM_ARGS } from "./test/quizGlobe/lib/pw.mjs";
import { openQuiz, pumpUntil, settle, frames } from "./test/quizGlobe/lib/page.mjs";
const page = await (await chromium.launch({ args: CHROMIUM_ARGS })).newPage();
const state = await openQuiz(page, { variant: "engine", mode: "states", region: "US" });
await pumpUntil(page, () => !!window.__mfQuizMap);   // the kit's map
await settle(page);                                 // tiles in, no motion, 30 frames
await frames(page, 30);                             // advance the virtual clock 0.5 s
```

- Serves `QUIZ_HEADER + maps + QUIZ_EMBED_HTML` (the maps QuizWebView would
  pick for that mode) at `http://localhost:8790/quiz.html`, so the kit sets
  `window.__mfQuizMap`. Sends `INIT` through `window.__embedApply` with
  QuizWebView's props; `props: { party: {...} }`, `htmlMode: null` and
  `init: false` cover parties (see `smoke.mjs`). Messages the page posts to the
  host land in `window.__qgMessages` (a stub `window.ReactNativeWebView`, which
  also makes the kit take its native path).
- Tiles: `server.arcgisonline.com` gets deterministic synthetic JPEGs (a
  continuous fake planet with per-pixel noise and a 10 degree graticule);
  `tiles.openfreemap.org` gets a TileJSON, MVT tiles with a `place` layer
  (country labels and capitals from the kit's `CAPITALS`) and glyph PBFs with
  procedural SDF boxes, so the reveal's name layers lay out and draw (as boxes,
  not letters). `flagcdn.com` gets generated PNGs, Wikipedia summaries a stub.
  Any other outside request is refused and listed in `state.blocked`.
- `clock: "virtual"` (default, `lib/init.js`): `performance.now`, `Date.now`,
  `requestAnimationFrame`, `setTimeout`, `setInterval` and CSS animations run on
  a clock only the harness advances (`__qg.frame(dt)`, `__qg.advance(ms)`);
  `Math.random` is seeded. Network, workers and MessageChannel stay real, so
  loading needs `pumpUntil`/`settle`, which run frames with short real pauses.
  `clock: "real"` leaves time alone (perf). `gl: true` counts WebGL calls.
- `lib/quiz.mjs`: `currentAnswer(page)` (the round's answer, read from the
  screen's state), `interiorPoints(file)` (a point inside each country/state),
  `project`, `visibleOther`, `tap`.

## 3. Visual parity

```sh
node test/quizGlobe/visual.mjs [--only home,greece-z7] [--threshold 8]
```

Scenes: `home`, `europe-z4`, `greece-z7`, `gibraltar-z11` (Capitals, whose
max zoom is 11; Countries stops at 7), `states-us`, `states-in`, `wrong-pick`
and `correct-pick` (shots 50 to 1500 ms after the tap: flash, arrow, flag,
reveal flight), `capitals-reveal` (answer fill, arc, pair camera, up to 3 s).
Per shot: the whole page and the map canvas alone (everything else hidden),
`a`/`b`/`diff` PNGs under `out/results/visual-<a>-vs-<b>/<scene>/`, and stats
(share of pixels differing, over the threshold, max delta) plus the camera
delta in `summary.json`. The round clock chip is masked in page diffs (it
counts virtual time since the run started, which depends on load length).
Exit 1 when a canvas shot differs over the threshold.

Between shots, frames run in lockstep (`frames()` in `lib/page.mjs`): after
each virtual frame the harness waits, in real time, for a real rendering
update (animation events) and for every tile the frame requested, so a camera
flight into new ground draws the same tiles on the same frame in every run.
The **canvas** diff is the parity measure. The page diff also covers the
kit's DOM (cards, flags, markers), whose image loads and animation events
still land on real time, so it can show a card mid-fade one frame apart even
stock vs stock.

## 4. Motion parity

```sh
node test/quizGlobe/sequences/gen.mjs     # regenerate the sequences
node test/quizGlobe/motion.mjs [--only touch-fling,pinch-zoom]
```

`sequences/*.json` are input recordings as data (schema in `sequences/gen.mjs`):
touch fling, slow drag, fling while zoomed, pinch in and out, mouse fling,
trackpad scroll, trackpad pinch (Ctrl-wheel), wheel notches, held arrow keys,
a States fling. Each is replayed through CDP (`Input.dispatchTouchEvent`,
`dispatchMouseEvent`, `dispatchKeyEvent`) on the virtual clock: every event at
its exact time, each confirmed handled before the clock moves, then one frame.
Every sequence starts from its own fixed `camera` (the kit's opening camera
depends on when the map's `load` fired). The camera
(`getCenter/getZoom/getBearing/getPitch/isMoving`) is recorded each frame and the two paths are compared frame by frame (max deviation in degrees,
zoom and approximate px). Paths are in `out/results/motion-<a>-vs-<b>/`.
"dropped" counts events the page never saw (Chromium's touch slop swallows the
first few px of a drag); it is the same in every run.

## 5. Performance

```sh
node test/quizGlobe/perf.mjs [--profiles desktop-4x,desktop-6x,iphone,chromebook]
    [--scenarios spin,fling,pinch,tap] [--modes cost,realtime] [--repeat 1]
```

Profiles: 1280x800 at 4x and 6x CPU throttle, iPhone (393x852, DPR 3, touch,
4x), Chromebook (1366x768, DPR 1, 4 cores/4 GB so the kit takes its weak-device
path, 6x). WebKit is tried and reported; it is not installed here.

- `cost` (comparable): virtual clock, identical camera path in both builds
  after a warm-up pass. Per frame: main-thread ms of the rAF callbacks
  (throttled), ms for the GPU to finish (a 1px `readPixels`; SwiftShader, so
  CPU-rendered), draw calls, `bufferData`/`bufferSubData`/`texImage2D`/
  `texSubImage2D` bytes. `tap` is a wrong pick: bytes uploaded during the
  flash's first second.
- `realtime`: real clock, inputs at real times, rendered-frame intervals
  (p50/p90/p99, % over 16.7 and 33 ms) and main-thread busy %. SwiftShader caps
  the GPU process at a few fps for any build, so these frame times do not
  predict a phone.

## 6. Mode smoke

```sh
node test/quizGlobe/smoke.mjs [--variants stock,engine] [--only states-US,party-host]
```

Countries, Shapes, Capitals, States US/IN/BR, a Countries party race as host
and as guest. Each: loads, the globe renders (not blank), a tap on the answer
is accepted (the round moves on, or the party posts a `quizPartyIntent`), no
page errors or console errors. Screenshots before and after the pick in
`out/results/smoke/<variant>/`.

## Known gaps

- Glyphs are boxes, not letters; label layout (collisions, placement) still
  runs on real place data.
- The synthetic imagery is a pattern, not photographs: diffs test geometry,
  sampling and blending, not how real imagery looks.
- Frame times are SwiftShader's. Real-device feel is the owner's phone test.
