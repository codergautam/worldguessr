# Globe performance handoff (2026-12-16)

Throwaway branch for moving the quiz globe work to another session. Do not merge.

## quiz-kit/
- `index.js`: the edited `@mapfinder/quiz-kit` `dist/index.js` from the Mac's node_modules. It is not yet repacked into `vendor/mapfinder-quiz-kit-0.1.0.tgz` and has no patch file.
- `index.js.diff`: the changes against the vendored tarball as it stood in the working tree (which already had other uncommitted changes in it):
  1. `isWeakDevice` no longer counts iPhone/iPad as weak. WebKit reports 4 cores there, which halved the tile cache (satellite cache 18 tiles with 14 on screen on an iPhone 16e).
  2. `reuseWrappedTwins`: patches MapLibre's `TileManager.prototype._updateRetainedTiles` so a loaded tile still in view under another wrap is re-keyed instead of reloaded. Verified in headless WebKit: 4 re-keys and 0 reloads over spins across the date line; hit tests matched raw geometry at 335 of 336 points (the miss is on the GW/GN border line).
  3. Inertia `zoomstart` (originalEvent touchend/mouseup) no longer restores `raster-fade-duration` mid-glide.
  4. `quiz-flare` animates its level through the constant `fill-opacity`; feature state changes only at a flash's start and end. On the phone, buffer uploads around taps fell from 94 MB to 18 MB.
- Measured on the phone: the frame-drop rate in spins stayed about 3% after 2-4. Item 1 is what the owner felt most.

## proto/: purpose-built WebGL globe prototype
- `src/`: renderer (`main.js`, `camera.js`, `tiles.js`, `tess.js`, `data.js`, `worker.js`). Build with `build.mjs` (reads `public/modes/countries.json` by absolute Mac path; change `SRC`). Output: `out/proto.js` (self-contained; injected as a page), `out/test.html`.
- 4 draw calls and about 147k indices per frame against MapLibre's 43-140 and 1.9M at a similar view. Imagery matches MapLibre at zoom 7 (Greece) and 11 (Gibraltar): see `shots/*-side.png`.
- Harness scripts at the top level (`bench.mjs`, `compare.mjs`, `mlharness.mjs` with `ml/extract.mjs` to rebuild the MapLibre page from `mobile/src/generated/quizEmbedHtml.ts`), results in `results/`.
- Owner's iPhone verdict: clearly better for lag, deep zoom now looks good, but the MOTION FEEL of panning and pinch zoom is worse than the real game. Next step (unfinished when the session moved): port MapLibre 6.16's exact gesture maths (HandlerInertia with the kit's dragPan {linearity 0.3, deceleration 1400, maxSpeed 1800}, globe pan mapping that keeps the point under the finger, touch zoom around the pinch centre, scroll zoom rates, the kit's touch-release tweak) and verify by replaying identical recorded touch sequences through both engines and comparing camera paths per frame.

## Still on the Mac (not in this branch)
- `mobile/src/components/quiz/QuizWebView.tsx` has temporary dev-only probe code and a dev switch that loads `mobile/src/generated/protoGlobeDev.ts` (the prototype page) for Countries. Both are to be removed.
- `mobile/src/generated/quizEmbedHtml.ts` was regenerated from the edited kit with `node embed/build.mjs quiz`.
