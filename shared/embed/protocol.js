// postMessage protocol between the mobile WebView host and the chrome-less
// /embed/* web pages that render the real Leaflet maps (components/Map.js for
// the live map, components/ResultsMap.js for the all-rounds results map).
// Shared by web (@/shared/embed/protocol) and mobile (@shared/embed/protocol).

// Inbound: host (mobile / iframe parent) → embed page.
export const INBOUND = {
  INIT: "init", // { type, props } — full initial props
  UPDATE_PROPS: "updateProps", // { type, props } — partial props, merged
  // { type } — quiz embed only (quizEntry.jsx): the host is done with whatever
  // it put between two runs (an ad); the page restarts the run now.
  QUIZ_RESUME: "quizResume",
  // { type, gameId, runId } — close the current party's standings sheet.
  QUIZ_CLOSE_PARTY_LAYER: "quizClosePartyLayer",
};

// Outbound: embed page → host.
export const OUTBOUND = {
  READY: "ready", // { type } — Leaflet mounted; host may now send props
  GUESS: "guess", // { type, lat, lng } — user placed/moved the pin
  KM: "km", // { type, km } — distance string at reveal
  OPEN_MAPS: "openMaps", // { type, lat, lng, panoId? } — open external maps link
  // { type } — on answer reveal, the map has finished resizing to its new
  // (full) size and is fitted/about to fly. The host uses this exact signal to
  // unclip the map to full-screen with no resize flicker (no guessed delay).
  REVEAL_READY: "revealReady",
  // { type } — Street View embed only (svEntry.jsx): the WebGL pano's base
  // tiles are painted (or load failed / 8s failsafe fired). THIS is the
  // loading-cover signal — the WebView's own onLoadEnd fires when the document
  // loads, milliseconds in, while the canvas is still black.
  SV_LOADED: "svLoaded",
  // { type, panoId } — Street View embed only: the prefetchPano's base tiles
  // are on the GPU; a swap to it paints in one frame. The host may now answer
  // commitPreload with 'ready' (the instant, Moving-mode round transition).
  SV_PREFETCHED: "svPrefetched",
  // Quiz embed only (embed/quizEntry.jsx, the kit's round screens).
  // { type, mode, total, board? } — a run beat the stored best (the host
  // persists it). board: a race's board, "islands" for World with the island
  // nations, which keeps its own best (shared/modes/run.js bestId).
  QUIZ_BEST: "quizBest",
  // { type, id, body } — a finished run's storeGame body (shared/modes/run.js);
  // the host adds the session secret and posts it.
  QUIZ_RUN: "quizRun",
  QUIZ_RETRY_PREVIEW: "quizRetryPreview",
  // { type } — sign in to submit the run currently being previewed.
  QUIZ_CLAIM: "quizClaim",
  // { type } — a run reached its summary.
  QUIZ_RUN_END: "quizRunEnd",
  QUIZ_SHARE: "quizShare",
  // { type } — Play again was pressed; the page waits for INBOUND.QUIZ_RESUME.
  QUIZ_PLAY_AGAIN: "quizPlayAgain",
  // { type } — the summary's Quizzes button: back to the hub.
  QUIZ_EXIT: "quizExit",
  // { type, gameId, runId, pick } — one scoped quiz party gameplay intent.
  QUIZ_PARTY_INTENT: "quizPartyIntent",
  // { type, gameId, runId, open } — a standings sheet takes Back first.
  QUIZ_PARTY_LAYER: "quizPartyLayer",
};

// The embed page exposes window[APPLY_FN](messageObject) so the RN host can
// deliver inbound messages via WebView.injectJavaScript (more reliable than
// postMessage from RN → WebView content). The page ALSO listens for window
// 'message' events so it still works as an iframe.
export const APPLY_FN = "__embedApply";
