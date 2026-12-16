/**
 * A quiz run: web's own round screens (@mapfinder/quiz-kit, the MapLibre
 * globe) in a WebView, from the bundle embed/quizEntry.jsx builds
 * (`node embed/build.mjs quiz`). Same bridge as EmbeddedMap: props go in
 * through window.__embedApply, the page posts what a run leaves behind.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { ActivityIndicator, NativeModules, Platform, Share, StyleSheet, Text, View } from 'react-native';
import { type WebViewMessageEvent } from 'react-native-webview';
import { WebView, type WebViewHandle } from '../ui/WebView';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { quizOf } from '@shared/modes/client';
import { QUIZ_EMBED_HTML, QUIZ_HEADER, QUIZ_MAPS } from '../../generated/quizEmbedHtml';
import { INBOUND, OUTBOUND, APPLY_FN } from '@shared/embed/protocol';
import { partyQuizAnalytics, soloQuizAnalytics } from '@shared/modes/quizAnalytics';
import { devShortRounds } from '../../services/quizDevShort';
import { logEvent } from '../../services/analytics';
import type { QuizRunBody } from '@shared/modes/run';
import { Pressable } from '../ui/SfxPressable';
import { colors, t } from '../../shared';
import { SITE_URL } from '../../constants/config';
import { useSettingsStore } from '../../store/settingsStore';
import type { QuizBests } from '../../services/quizStore';
import { GAME_HUD_MAX_FONT_MULT } from '../../styles/webType';
import type { GameData } from '../../store/multiplayerStore';

// The page is ~4 MB of script (MapLibre and its worker); slow phones need a while.
const READY_TIMEOUT_MS = 20000;
// wgProbe (dev only): frame-timing probe that runs before the kit bundle; its
// batched summaries are relayed to the Mac collector at the Metro host.
const WG_PROBE_HTML: string = __DEV__ ? "<script>// wgProbe: per-frame WebGL/MapLibre timing for the quiz globe. Dev-only.\n// Must run BEFORE the quiz-kit bundle (it wraps Worker and requestAnimationFrame).\n// Output: batched ReactNativeWebView.postMessage({type:\"wgProbe\", batch:[...]}),\n// or window.__wgProbeOut (array) when there is no React Native bridge.\n// Config: window.__wgProbeCfg = { fence: true, raw: true, flushMs: 1000, idleMs: 300 }\n(function () {\n  \"use strict\";\n  if (window.__wgProbe) return;\n  var cfg = Object.assign({ fence: true, fenceMode: \"status\", raw: true, flushMs: 1000, idleMs: 300, tapMs: 1000, maxFrames: 900 }, window.__wgProbeCfg || {});\n  var now = performance.now.bind(performance);\n  var T0 = now();\n  // hist buckets <=16.7, 16.7-20, 20-25, 25-33, 33-50, >50 ms. WebKit's rAF timestamps are whole\n  // milliseconds and jitter, so a 1-vsync frame reads 16-18 ms and a 2-vsync frame 33-35 ms.\n  // The vsync-multiple edges get that slack: bucket 0 = one vsync, 25-33 = two, 33-50 = three.\n  var BUCKETS = [18.5, 20, 25, 35.5, 51.5];\n  var out = window.__wgProbeOut = window.__wgProbeOut || [];\n  var queue = [], flushTimer = 0, errors = 0;\n\n  function post(msg) {\n    queue.push(msg);\n    if (!flushTimer) flushTimer = setTimeout(flush, cfg.flushMs);\n  }\n  function flush() {\n    flushTimer = 0;\n    if (!queue.length) return;\n    var batch = queue; queue = [];\n    var payload = { type: \"wgProbe\", v: 1, batch: batch };\n    try {\n      if (window.ReactNativeWebView && window.ReactNativeWebView.postMessage) window.ReactNativeWebView.postMessage(JSON.stringify(payload));\n    } catch (e) { errors++; }\n    out.push(payload);\n    if (out.length > 50) out.shift();\n  }\n  function safe(fn) { return function () { try { return fn.apply(this, arguments); } catch (e) { errors++; if (errors < 5) post({ kind: \"error\", msg: String(e && e.stack || e).slice(0, 400) }); } }; }\n  var r1 = function (x) { return Math.round(x * 10) / 10; };\n\n  // ---------- timer resolution (WebKit coarsens performance.now) ----------\n  var timerRes = (function () {\n    var best = Infinity;\n    for (var k = 0; k < 5; k++) { var a = now(), b = a; while (b === a) b = now(); if (b - a < best) best = b - a; }\n    return r1(best * 1000) / 1000;\n  })();\n\n  // ---------- per-frame state ----------\n  function glCounters() { return { tex: 0, texB: 0, texT: 0, bmp: 0, sub: 0, subB: 0, subT: 0, mip: 0, mipT: 0, bd: 0, bdB: 0, bdT: 0, bs: 0, bsB: 0, bsT: 0, draws: 0, idx: 0, sync: 0, syncT: 0 }; }\n  var asyncGl = glCounters();   // GL calls outside any rAF callback (e.g. tile uploads in message tasks)\n  var pend = { tilesReq: 0, tilesArr: 0, satPost: 0, satArr: 0, satLat: 0, inputs: 0, long: 0, longMs: 0 };\n  var cur = null, frameIdx = 0, inRaf = 0, inRender = false;\n  var G = null;             // active gesture\n  var gestureId = 0;\n  var touches = 0, lastTouchEnd = 0, tapUntil = 0, dragging = false, dragEnded = 0, easeKind = null, easeSeq = 0, inertiaSeq = -1;\n  var lastCam = null, lastAdvanceTs = 0;\n  var map = null, gl = null, fences = [];\n  var loopOn = false;\n\n  function newFrame(ts, start) {\n    cur = { i: frameIdx++, ts: ts, t0: start, late: start - ts, raf: 0, cbs: 0, rS: 0, rE: 0, style: 0, src: 0, place: 0, paint: 0,\n      adv: 0, dLng: 0, dZ: 0, phase: \"\", moving: 0, gl: glCounters(), agl: asyncGl, fLag: -1, fMs: -1 };\n    asyncGl = glCounters();\n    var p = pend; cur.tilesReq = p.tilesReq; cur.tilesArr = p.tilesArr; cur.satPost = p.satPost; cur.satArr = p.satArr; cur.satLat = p.satLat;\n    cur.inputs = p.inputs; cur.long = p.long; cur.longMs = p.longMs;\n    pend = { tilesReq: 0, tilesArr: 0, satPost: 0, satArr: 0, satLat: 0, inputs: 0, long: 0, longMs: 0 };\n  }\n  function C() { return inRaf ? cur.gl : asyncGl; }\n\n  // Called at the start of the first rAF callback of a rendering update.\n  var onTick = safe(function (ts, start) {\n    if (cur && cur.ts === ts) return;\n    if (cur) closeFrame(cur);\n    newFrame(ts, start);\n    pollFences();\n  });\n\n  function closeFrame(f) {\n    // camera + phase\n    if (map) {\n      var c = map.getCenter(), z = map.getZoom();\n      if (lastCam) { f.dLng = c.lng - lastCam[0]; f.dLat = c.lat - lastCam[1]; f.dZ = z - lastCam[2]; }\n      f.adv = lastCam && (f.dLng !== 0 || f.dLat !== 0 || f.dZ !== 0) ? 1 : 0;\n      lastCam = [c.lng, c.lat, z];\n      if (!f.rE) f.moving = map.isMoving() ? 1 : 0;\n    }\n    if (f.adv) { f.camGap = lastAdvanceTs ? f.ts - lastAdvanceTs : 0; lastAdvanceTs = f.ts; }\n    if (!f.phase) f.phase = phaseOf(f);\n    if (G) {\n      if (G.frames.length < cfg.maxFrames) G.frames.push(f);\n      if (f.moving || touches || f.ts < tapUntil || f.rS) G.lastBusy = f.ts;\n      if (!touches && !f.moving && f.ts > tapUntil && f.ts - G.lastBusy > cfg.idleMs) endGesture();\n    }\n  }\n\n  function phaseOf(f) {\n    if (touches >= 2 || (map && map.touchZoomRotate && map.touchZoomRotate.isActive && map.touchZoomRotate.isActive() && touches)) return \"pinch\";\n    if (dragging) return \"drag\";\n    if (f.moving && inertiaSeq === easeSeq && dragEnded) return \"inertia\";\n    if (f.ts < tapUntil) return \"postTap\";\n    if (f.moving) return easeKind || \"ease\";\n    return touches ? \"hold\" : \"idle\";\n  }\n\n  // ---------- requestAnimationFrame wrapper (runs before the kit/MapLibre) ----------\n  var origRaf = window.requestAnimationFrame.bind(window);\n  window.requestAnimationFrame = function (cb) {\n    return origRaf(function (ts) {\n      var s = now();\n      onTick(ts, s);\n      inRaf++;\n      try { return cb(ts); } finally {\n        inRaf--;\n        if (cur) { cur.raf += now() - s; cur.cbs++; }\n      }\n    });\n  };\n  function loop() { if (!loopOn) return; window.requestAnimationFrame(loop); }\n  function startLoop() { if (!loopOn) { loopOn = true; window.requestAnimationFrame(loop); } }\n\n  // ---------- Worker wrapper (kit's satellite worker is a Blob worker) ----------\n  var OrigWorker = window.Worker;\n  var satJobs = new Map(), satStats = { posts: 0, arr: 0, lat: [] , mlMsgs: 0 };\n  if (OrigWorker) {\n    var W = function (url, opts) {\n      var w = new OrigWorker(url, opts);\n      var po = w.postMessage;\n      w.postMessage = function (m, t) {\n        try {\n          if (m && typeof m === \"object\" && \"coords\" in m && \"id\" in m) { satJobs.set(m.id, now()); pend.satPost++; satStats.posts++; }\n          else if (m && typeof m === \"object\" && m.cancel && \"id\" in m) satJobs.delete(m.id);\n          else satStats.mlMsgs++;\n        } catch (e) {}\n        return po.apply(w, arguments);\n      };\n      w.addEventListener(\"message\", function (e) {\n        try {\n          var d = e.data;\n          if (d && typeof d === \"object\" && \"id\" in d && (\"image\" in d || \"error\" in d) && satJobs.has(d.id)) {\n            var lat = now() - satJobs.get(d.id); satJobs.delete(d.id);\n            pend.satArr++; pend.satLat = Math.max(pend.satLat, lat); satStats.arr++; if (satStats.lat.length < 2000) satStats.lat.push(lat);\n          }\n        } catch (err) {}\n      });\n      return w;\n    };\n    W.prototype = OrigWorker.prototype;\n    window.Worker = W;\n  }\n\n  // ---------- input ----------\n  var opt = { capture: true, passive: true };\n  window.addEventListener(\"touchstart\", safe(function (e) {\n    touches = e.touches.length;\n    if (touches === 1 && (!G || G.touchEnded)) { if (G) endGesture(); beginGesture(\"touch\"); }\n  }), opt);\n  window.addEventListener(\"touchmove\", function () { pend.inputs++; }, opt);\n  var tEnd = safe(function (e) { touches = e.touches.length; if (!touches) { lastTouchEnd = now(); if (G) G.touchEnded = true; } });\n  window.addEventListener(\"touchend\", tEnd, opt);\n  window.addEventListener(\"touchcancel\", tEnd, opt);\n  window.addEventListener(\"pointermove\", function (e) { if (e.pointerType === \"mouse\" && e.buttons) pend.inputs++; }, opt);\n\n  // ---------- long tasks / animation frames ----------\n  var supported = (window.PerformanceObserver && PerformanceObserver.supportedEntryTypes) || [];\n  // Event Timing (WebKit has it; no longtask/LoAF there): input delay for taps, not for touchmove.\n  if (supported.indexOf(\"event\") >= 0) {\n    try {\n      new PerformanceObserver(function (list) {\n        list.getEntries().forEach(function (en) { if (G && G.events.length < 20 && /^(pointerdown|pointerup|touchstart|touchend|mousedown|mouseup|click)$/.test(en.name)) G.events.push([en.name, r1(en.startTime), r1(en.processingStart - en.startTime), r1(en.duration)]); });\n      }).observe({ type: \"event\", durationThreshold: 16, buffered: false });\n    } catch (e) {}\n  }\n  [\"longtask\", \"long-animation-frame\"].forEach(function (type) {\n    if (supported.indexOf(type) < 0) return;\n    try {\n      new PerformanceObserver(function (list) {\n        list.getEntries().forEach(function (en) { pend.long++; pend.longMs += en.duration; if (G) { G.long.push([r1(en.startTime), r1(en.duration), type[0]]); } });\n      }).observe({ type: type, buffered: false });\n    } catch (e) {}\n  });\n\n  // ---------- gestures ----------\n  function beginGesture(why) {\n    G = { id: ++gestureId, why: why, start: now(), frames: [], long: [], events: [], lastBusy: now(), touchEnded: false, sat0: satStats.arr, satLat0: satStats.lat.length,\n      markers: document.querySelectorAll(\".maplibregl-marker\").length };\n    lastAdvanceTs = 0;\n    if (!inRaf) cur = null; // drop the stale frame from before the pause; first frame has no dt\n    startLoop();\n  }\n  function endGesture() {\n    var g = G; G = null; loopOn = false;\n    if (!g || g.frames.length < 3) return;\n    try { post(summarize(g)); } catch (e) { errors++; post({ kind: \"error\", msg: \"summarize: \" + String(e).slice(0, 300) }); }\n  }\n\n  function pct(a, p) { if (!a.length) return 0; var s = a.slice().sort(function (x, y) { return x - y; }); return r1(s[Math.min(s.length - 1, Math.floor(p * (s.length - 1) + 0.5))]); }\n  function hist(a) { var h = [0, 0, 0, 0, 0, 0]; a.forEach(function (d) { var k = 0; while (k < 5 && d > BUCKETS[k]) k++; h[k]++; }); return h; }\n  function sumGl(fs, key) {\n    var t = glCounters();\n    fs.forEach(function (f) { var c = f[key]; for (var k in t) t[k] += c[k]; });\n    return { tex: t.tex, texMB: r1(t.texB / 1048576), texMs: r1(t.texT), bmp: t.bmp, sub: t.sub, subMB: r1(t.subB / 1048576), subMs: r1(t.subT), mip: t.mip, mipMs: r1(t.mipT),\n      bd: t.bd, bdMB: r1(t.bdB / 1048576), bdMs: r1(t.bdT), bs: t.bs, bsMB: r1(t.bsB / 1048576), bsMs: r1(t.bsT), draws: t.draws, idxK: Math.round(t.idx / 1000), sync: t.sync, syncMs: r1(t.syncT) };\n  }\n  function stats(fs) {\n    var dts = fs.map(function (f) { return f.dt; }).filter(function (d) { return d > 0; });\n    var rcpu = fs.filter(function (f) { return f.rE; }).map(function (f) { return f.rE - f.rS; });\n    var animStall = 0, inStall = 0, noRender = 0;\n    fs.forEach(function (f) {\n      if (f.phase === \"drag\" || f.phase === \"pinch\") { if (f.inputs && !f.adv) inStall++; }\n      else if (f.moving && !f.adv) animStall++;\n      if ((f.moving || f.phase === \"drag\") && !f.rS) noRender++;\n    });\n    var lags = fs.filter(function (f) { return f.fLag >= 0; }).map(function (f) { return f.fLag; });\n    var dropped = dts.reduce(function (a, d) { return a + Math.max(0, Math.round(d / 16.667) - 1); }, 0);\n    return { n: fs.length, hist: hist(dts), dropped: dropped, p50: pct(dts, 0.5), p95: pct(dts, 0.95), p99: pct(dts, 0.99), max: r1(Math.max.apply(null, dts.concat([0]))),\n      render: { n: rcpu.length, p50: pct(rcpu, 0.5), p95: pct(rcpu, 0.95), max: r1(Math.max.apply(null, rcpu.concat([0]))) },\n      rafWork: { p95: pct(fs.map(function (f) { return f.raf; }), 0.95), max: r1(Math.max.apply(null, fs.map(function (f) { return f.raf; }))) },\n      late: { p95: pct(fs.map(function (f) { return f.late; }), 0.95), max: r1(Math.max.apply(null, fs.map(function (f) { return f.late; }))) },\n      stallInput: inStall, stallAnim: animStall, noRender: noRender,\n      fenceLag: lags.length ? { n: lags.length, f0: lags.filter(function (x) { return x === 0; }).length, f1: lags.filter(function (x) { return x === 1; }).length, f2: lags.filter(function (x) { return x === 2; }).length, f3: lags.filter(function (x) { return x >= 3; }).length } : null,\n      gl: sumGl(fs, \"gl\"), agl: sumGl(fs, \"agl\"),\n      tiles: fs.reduce(function (a, f) { a[0] += f.tilesReq; a[1] += f.tilesArr; a[2] += f.satArr; return a; }, [0, 0, 0]) };\n  }\n  function breakdown(f) {\n    var g = f.gl, a = f.agl;\n    return { i: f.i, ph: f.phase, dt: r1(f.dt), late: r1(f.late), raf: r1(f.raf), cbs: f.cbs, render: f.rE ? r1(f.rE - f.rS) : null,\n      style: r1(f.style), src: r1(f.src), place: r1(f.place), paint: r1(f.paint), adv: f.adv, inputs: f.inputs, moving: f.moving,\n      gl: { tex: g.tex, texKB: Math.round(g.texB / 1024), texMs: r1(g.texT), bmp: g.bmp, sub: g.sub, subKB: Math.round(g.subB / 1024), subMs: r1(g.subT), mip: g.mip, mipMs: r1(g.mipT),\n        bd: g.bd, bdKB: Math.round(g.bdB / 1024), bs: g.bs, bsKB: Math.round(g.bsB / 1024), bufMs: r1(g.bdT + g.bsT), draws: g.draws, idxK: Math.round(g.idx / 1000), sync: g.sync, syncMs: r1(g.syncT) },\n      between: { tex: a.tex + a.sub, texKB: Math.round((a.texB + a.subB) / 1024), texMs: r1(a.texT + a.subT + a.mipT), bmp: a.bmp, bufKB: Math.round((a.bdB + a.bsB) / 1024), sync: a.sync },\n      tiles: [f.tilesReq, f.tilesArr], sat: [f.satPost, f.satArr, r1(f.satLat)], long: [f.long, r1(f.longMs)], fenceLag: f.fLag, fenceMs: f.fMs === -1 ? null : r1(f.fMs) };\n  }\n  function summarize(g) {\n    var fs = g.frames;\n    for (var k = 1; k < fs.length; k++) fs[k].dt = fs[k].i === fs[k - 1].i + 1 ? fs[k].ts - fs[k - 1].ts : 0;\n    fs[0].dt = 0;\n    var groups = {};\n    var drag = fs.filter(function (f) { return f.phase === \"drag\"; });\n    var third = Math.ceil(drag.length / 3);\n    drag.forEach(function (f, j) { f.sub = j < third ? \"dragA\" : j < 2 * third ? \"dragB\" : \"dragC\"; });\n    fs.forEach(function (f) { var p = f.sub || f.phase; (groups[p] = groups[p] || []).push(f); });\n    var phases = {};\n    Object.keys(groups).forEach(function (p) { phases[p] = stats(groups[p]); });\n    var motion = fs.filter(function (f) { return f.moving || f.phase === \"drag\" || f.phase === \"pinch\"; });\n    var gaps = fs.filter(function (f) { return f.camGap > 0; }).map(function (f) { return f.camGap; });\n    var worst = fs.filter(function (f) { return f.dt > 0 || f.rE; }).sort(function (a, b) { return Math.max(b.dt, b.rE - b.rS) - Math.max(a.dt, a.rE - a.rS); }).slice(0, 5).map(breakdown);\n    var lat = satStats.lat.slice(g.satLat0);\n    var canvas = map && map.getCanvas();\n    var msg = { kind: \"gesture\", id: g.id, why: g.why, t: Math.round(g.start - T0), dur: Math.round(fs[fs.length - 1].ts - fs[0].ts), frames: fs.length,\n      canvas: canvas ? [canvas.width, canvas.height] : null, markers: g.markers, resizes: g.resizes || 0,\n      all: stats(fs), motion: motion.length ? stats(motion) : null, phases: phases,\n      camGaps: { n: gaps.length, p50: pct(gaps, 0.5), p95: pct(gaps, 0.95), max: r1(Math.max.apply(null, gaps.concat([0]))), over25: gaps.filter(function (x) { return x > 25; }).length },\n      sat: { arr: satStats.arr - g.sat0, latP50: pct(lat, 0.5), latP95: pct(lat, 0.95), latMax: r1(Math.max.apply(null, lat.concat([0]))) },\n      long: g.long.slice(0, 20), events: g.events, worst: worst, errors: errors };\n    if (cfg.raw) {\n      msg.rawCols = \"i,dt,late,raf,render,style,src,place,paint,adv,inputs,moving,phase,texKB,subKB,texMs,bufKB,draws,syncMs,betweenTexKB,betweenTexMs,tilesArr,satArr,fenceLag\";\n      msg.raw = fs.map(function (f) {\n        var c = f.gl, a = f.agl;\n        return [f.i, r1(f.dt), r1(f.late), r1(f.raf), f.rE ? r1(f.rE - f.rS) : -1, r1(f.style), r1(f.src), r1(f.place), r1(f.paint), f.adv, f.inputs, f.moving, f.sub || f.phase,\n          Math.round(c.texB / 1024), Math.round(c.subB / 1024), r1(c.texT + c.subT + c.mipT), Math.round((c.bdB + c.bsB) / 1024), c.draws, r1(c.syncT),\n          Math.round((a.texB + a.subB) / 1024), r1(a.texT + a.subT + a.mipT), f.tilesArr, f.satArr, f.fLag];\n      });\n    }\n    return msg;\n  }\n\n  // ---------- GL fences: GPU completion estimate ----------\n  function pollFences() {\n    if (!gl || !fences.length) return;\n    while (fences.length) {\n      var fe = fences[0], done;\n      if (cfg.fenceMode === \"wait\") { var r = gl.clientWaitSync(fe.s, 0, 0); done = r === gl.ALREADY_SIGNALED || r === gl.CONDITION_SATISFIED; }\n      else done = gl.getSyncParameter(fe.s, gl.SYNC_STATUS) === gl.SIGNALED;\n      if (!done) break;\n      fe.f.fLag = cur.i - fe.f.i - 1; // 0 = signaled by the very next rendering update\n      fe.f.fMs = now() - fe.t;        // upper bound; resolution = one frame\n      gl.deleteSync(fe.s); fences.shift();\n    }\n    while (fences.length > 8) { var old = fences.shift(); old.f.fLag = 99; gl.deleteSync(old.s); }\n  }\n\n  // ---------- attach to the map ----------\n  function wrapTimed(obj, name, field) {\n    var orig = obj[name];\n    if (!orig || orig.__wg) return;\n    var w = function () { var s = now(); try { return orig.apply(this, arguments); } finally { if (cur && inRender) cur[field] += now() - s; } };\n    w.__wg = true; obj[name] = w;\n  }\n  function bytesOfSource(src) {\n    if (!src) return 0;\n    if (src.byteLength !== undefined) return src.byteLength;\n    var w = src.width || src.videoWidth || 0, h = src.height || src.videoHeight || 0;\n    return w * h * 4;\n  }\n  function instrumentGl(g) {\n    if (g.__wg) return; g.__wg = true;\n    function wrap(name, fn) { var o = g[name]; if (!o) return; g[name] = function () { return fn(o, this, arguments); }; }\n    function timed(name, onCall) {\n      wrap(name, function (o, self, a) { var s = now(); try { return o.apply(self, a); } finally { try { onCall(C(), a, now() - s); } catch (e) {} } });\n    }\n    timed(\"texImage2D\", function (c, a, t) {\n      c.tex++; c.texT += t;\n      var last = a[a.length - 1];\n      if (a.length >= 9) c.texB += last && last.byteLength !== undefined ? last.byteLength : a[3] * a[4] * 4; else { c.texB += bytesOfSource(last); if (typeof ImageBitmap !== \"undefined\" && last instanceof ImageBitmap) c.bmp++; }\n    });\n    timed(\"texSubImage2D\", function (c, a, t) {\n      c.sub++; c.subT += t;\n      var last = a[a.length - 1];\n      if (a.length >= 9) c.subB += last && last.byteLength !== undefined ? last.byteLength : a[4] * a[5] * 4; else { c.subB += bytesOfSource(last); if (typeof ImageBitmap !== \"undefined\" && last instanceof ImageBitmap) c.bmp++; }\n    });\n    timed(\"generateMipmap\", function (c, a, t) { c.mip++; c.mipT += t; });\n    timed(\"bufferData\", function (c, a, t) { c.bd++; c.bdT += t; c.bdB += typeof a[1] === \"number\" ? a[1] : (a[1] && a[1].byteLength) || 0; });\n    timed(\"bufferSubData\", function (c, a, t) { c.bs++; c.bsT += t; c.bsB += a[4] ? a[4] * (a[2].BYTES_PER_ELEMENT || 1) : (a[2] && a[2].byteLength) || 0; });\n    wrap(\"drawElements\", function (o, self, a) { var c = C(); c.draws++; c.idx += a[1]; return o.apply(self, a); });\n    wrap(\"drawArrays\", function (o, self, a) { var c = C(); c.draws++; c.idx += a[2]; return o.apply(self, a); });\n    // Calls that force a synchronous round trip to WebKit's GPU process.\n    [\"getError\", \"getParameter\", \"readPixels\", \"getProgramParameter\", \"getShaderParameter\", \"checkFramebufferStatus\", \"finish\", \"getBufferSubData\", \"getUniformLocation\", \"getAttribLocation\", \"getExtension\"].forEach(function (name) {\n      timed(name, function (c, a, t) { c.sync++; c.syncT += t; });\n    });\n  }\n  function attach(m) {\n    map = m; lastCam = null;\n    gl = m.painter && m.painter.context && m.painter.context.gl;\n    if (gl) instrumentGl(gl);\n    var origRender = m._render;\n    m._render = function (paintTs) {\n      if (!cur || !inRaf) return origRender.apply(this, arguments);\n      var st = this.style, pa = this.painter;\n      if (st && !st.__wg) { st.__wg = true; wrapTimed(st, \"update\", \"style\"); wrapTimed(st, \"_updateSources\", \"src\"); wrapTimed(st, \"_updatePlacement\", \"place\"); }\n      if (pa && !pa.__wg) { pa.__wg = true; wrapTimed(pa, \"render\", \"paint\"); }\n      var f = cur;\n      f.rS = f.rS || now(); inRender = true;\n      try { return origRender.apply(this, arguments); } finally {\n        inRender = false; f.rE = now();\n        f.moving = this.isMoving() ? 1 : 0; f.phase = phaseOf(f);\n        if (cfg.fence && gl && gl.fenceSync && G) { try { var s = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0); if (s) fences.push({ s: s, f: f, t: now() }); } catch (e) {} }\n      }\n    };\n    var wrapEase = function (name) {\n      var o = m[name];\n      m[name] = function (opts, ev) {\n        easeSeq++;\n        if (name === \"easeTo\" && ev && ev.originalEvent && dragEnded && now() - dragEnded < 100) inertiaSeq = easeSeq;\n        else { easeKind = name === \"flyTo\" ? \"fly\" : \"ease\"; if (!G) beginGesture(name); }\n        return o.apply(this, arguments);\n      };\n    };\n    wrapEase(\"easeTo\"); wrapEase(\"flyTo\");\n    m.on(\"dragstart\", function () { dragging = true; dragEnded = 0; if (!G) beginGesture(\"drag\"); });\n    m.on(\"dragend\", function () { dragging = false; dragEnded = now(); });\n    m.on(\"movestart\", function () { if (!G) beginGesture(\"move\"); });\n    m.on(\"click\", function () { tapUntil = now() + cfg.tapMs; if (G) G.tap = (G.tap || 0) + 1; else beginGesture(\"tap\"); });\n    m.on(\"resize\", function () { if (G) G.resizes = (G.resizes || 0) + 1; });\n    m.on(\"dataloading\", function (e) { if (e.tile) pend.tilesReq++; });\n    m.on(\"data\", function (e) { if (e.tile && e.dataType === \"source\") pend.tilesArr++; });\n    var c = m.getCanvas(), attrs = gl && gl.getContextAttributes();\n    post({ kind: \"env\", ua: navigator.userAgent, dpr: window.devicePixelRatio, canvas: [c.width, c.height], css: [c.clientWidth, c.clientHeight], pixelRatio: m.getPixelRatio && m.getPixelRatio(),\n      attrs: attrs, timerResMs: timerRes, entryTypes: supported, coi: !!window.crossOriginIsolated, fence: !!(gl && gl.fenceSync) && cfg.fence, worker: !!OrigWorker,\n      maxTex: gl && gl.getParameter(gl.MAX_TEXTURE_SIZE), samples: gl && gl.getParameter(gl.SAMPLES) });\n  }\n  var polls = 0;\n  var poll = setInterval(safe(function () {\n    var m = window.__mfQuizMap;\n    if (m && m !== map && m.painter) attach(m);\n    if (++polls === 100 && !map) post({ kind: \"error\", msg: \"no window.__mfQuizMap after 20s: the localhost gate was not removed, or the globe never started\" });\n  }), 200);\n\n  window.__wgProbe = { cfg: cfg, flush: flush, end: endGesture, state: function () { return { gesture: G && G.id, frames: G && G.frames.length, fences: fences.length, errors: errors, sat: satStats }; } };\n})();\n</script>" : '';
const WG_MAP_GATE = 'location.hostname==="localhost"&&Reflect.set(window,"__mfQuizMap"';
function wgProbeRelay(msg: object) {
  if (!__DEV__) return;
  const host = '192.168.4.199';
  if (host) fetch(`http://${host}:8187/wgprobe`, { method: 'POST', body: JSON.stringify(msg) }).catch(() => {});
}
// A party can change boards without remounting the WebView.
function quizSource(mode: string | undefined, region: string) {
  if (__DEV__ && mode === 'countries') return { html: require('../../generated/protoGlobeDev').PROTO_GLOBE_HTML as string, baseUrl: SITE_URL };
  const pool = quizOf(mode)?.pool;
  const maps = !mode ? Object.values(QUIZ_MAPS).join('')
    : pool === 'board' ? QUIZ_MAPS[region]
    : QUIZ_MAPS.countries + (pool === 'shapes' ? QUIZ_MAPS.shapes : '');
  return { html: QUIZ_HEADER + maps + (__DEV__ ? WG_PROBE_HTML + QUIZ_EMBED_HTML.replace(WG_MAP_GATE, 'Reflect.set(window,"__mfQuizMap"') : QUIZ_EMBED_HTML), baseUrl: SITE_URL };
}

interface SoloProps {
  party?: undefined;
  mode: string;
  region: string;
  islands: boolean;
  standby: boolean;
  /** Null until local records are available. */
  bests: QuizBests | null;
  /** board: a race's board ("islands" keeps its own best). */
  onBest: (mode: string, total: number, board?: string) => void;
  onRun: (body: QuizRunBody) => void;
  onRunEnd: () => void;
  /** Play again was pressed: resolve when the run may restart (after an ad). */
  onPlayAgain: () => Promise<void>;
  onExit: () => void;
  /** A page (re)loaded and gets INIT: a new run starts. */
  onReady?: () => void;
}

interface PartyProps {
  party: { gameData: GameData; seat: string; timeOffset: number; blocked: boolean };
  closeLayerRef: RefObject<(() => boolean) | null>;
  onPartyIntent: (gameId: string, runId: string, pick: unknown) => void;
  onExit: (gameId: string, runId: string) => void;
}

const trackParty = partyQuizAnalytics(logEvent);

export default function QuizWebView(props: SoloProps | PartyProps) {
  const { party } = props;
  const mode = props.party ? undefined : props.mode;
  const region = props.party ? '' : props.region;
  const source = useMemo(() => quizSource(mode, region), [mode, region]);
  const webRef = useRef<WebViewHandle>(null);
  // wgProbe (dev only): run scripts queued on the Mac collector inside the page.
  useEffect(() => {
    if (!__DEV__) return;
    const host = '192.168.4.199';
    if (!host) return;
    const timer = setInterval(() => {
      fetch(`http://${host}:8187/cmd`).then((r) => r.text()).then((js) => {
        if (js) webRef.current?.injectJavaScript(`try{${js}}catch(e){}true;`);
      }).catch(() => {});
    }, 700);
    return () => clearInterval(timer);
  }, []);
  const [status, setStatus] = useState<'loading' | 'waiting' | 'ready' | 'failed'>('loading');
  const [slowLoad, setSlowLoad] = useState(false);
  // A retry remounts the WebView.
  const [attempt, setAttempt] = useState(0);
  const attemptRef = useRef(0);
  const readyRef = useRef(false);
  const solo = useRef<ReturnType<typeof soloQuizAnalytics> | null>(null);
  useEffect(() => {
    if (status === 'ready' && party) trackParty(party.gameData);
  }, [status, party]);
  const openLayer = useRef<{ gameId: string; runId: string } | null>(null);
  const language = useSettingsStore((s) => s.language);
  const sfxVolume = useSettingsStore((s) => s.sfxVolume);
  // The page is full screen under the native X and the system bars. The kit
  // reads env(safe-area-inset-*), which some Android WebViews report as 0.
  const { top, right, bottom, left } = useSafeAreaInsets();

  const settings = useMemo(() => ({
    lang: language, volume: sfxVolume, insets: { top, right, bottom, left },
  }), [language, sfxVolume, top, right, bottom, left]);
  const sentSettings = useRef<typeof settings | null>(null);
  const sentParty = useRef<PartyProps['party'] | undefined>(undefined);
  const latest = useRef({ props, settings });
  latest.current = { props, settings };

  const send = useCallback((msg: object) => {
    webRef.current?.injectJavaScript(`window.${APPLY_FN} && window.${APPLY_FN}(${JSON.stringify(msg)}); true;`);
  }, []);

  const closeLayerRef = props.party ? props.closeLayerRef : undefined;
  useEffect(() => {
    if (!closeLayerRef) return;
    closeLayerRef.current = () => {
      const layer = openLayer.current;
      const game = latest.current.props.party?.gameData;
      if (!readyRef.current || !layer || layer.gameId !== game?.gameId || layer.runId !== game?.runId) return false;
      send({ type: INBOUND.QUIZ_CLOSE_PARTY_LAYER, ...layer });
      return true;
    };
    return () => { closeLayerRef.current = null; };
  }, [closeLayerRef, send]);

  const fail = useCallback(() => {
    readyRef.current = false;
    openLayer.current = null;
    attemptRef.current += 1;
    setStatus('failed');
  }, []);

  useEffect(() => {
    if (status !== 'loading') return undefined;
    // Avoid flashing the spinner during the navigation fade on fast loads.
    const spinner = setTimeout(() => setSlowLoad(true), 450);
    const timer = setTimeout(fail, READY_TIMEOUT_MS);
    return () => {
      clearTimeout(spinner);
      clearTimeout(timer);
    };
  }, [status, attempt, fail]);

  // INIT already applied the settings. Repeating them on ready would fire
  // another language change during the globe's entrance.
  useEffect(() => {
    if (status !== 'ready' || !readyRef.current || (sentSettings.current === settings && sentParty.current === party)) return;
    const changes = { ...(sentSettings.current !== settings ? settings : {}), ...(sentParty.current !== party ? { party } : {}) };
    sentSettings.current = settings;
    sentParty.current = party;
    send({ type: INBOUND.UPDATE_PROPS, props: changes });
  }, [status, party, settings, send]);

  const revive = useCallback(() => {
    readyRef.current = false;
    openLayer.current = null;
    attemptRef.current += 1;
    setAttempt(attemptRef.current);
    setSlowLoad(false);
    setStatus('loading');
  }, []);

  // Standby lets the kit prepare its map with the clock and inputs stopped.
  const standby = !props.party && props.standby;
  const canStart = !!props.party || props.bests !== null;
  useEffect(() => {
    if (status !== 'waiting' || !canStart || readyRef.current || attempt !== attemptRef.current) return;
    const { props: current, settings: liveSettings } = latest.current;
    sentSettings.current = liveSettings;
    sentParty.current = current.party;
    const init = current.party
      ? { party: current.party }
      : { mode: current.mode, region: current.region, islands: current.islands, bests: current.bests, standby, devRounds: devShortRounds() };
    send({ type: INBOUND.INIT, props: { ...init, ...liveSettings } });
    if (standby) return;
    readyRef.current = true;
    if (!current.party) {
      solo.current = soloQuizAnalytics(logEvent, current);
      solo.current.start();
      current.onReady?.();
    }
    setStatus('ready');
  }, [status, canStart, standby, attempt, send]);

  const onMessage = useCallback((e: WebViewMessageEvent) => {
    if (attempt !== attemptRef.current) return;
    let msg: any;
    try {
      msg = JSON.parse(e.nativeEvent.data);
    } catch {
      return;
    }
    if (__DEV__ && msg?.type === 'wgProbe') { wgProbeRelay(msg); return; }
    const { props: current } = latest.current;
    if (msg?.type === OUTBOUND.READY) {
      if (readyRef.current) return;
      setStatus('waiting');
      return;
    }
    if (!readyRef.current) return;
    if (current.party) {
      const game = current.party.gameData;
      if (typeof msg?.gameId !== 'string' || msg.gameId !== game.gameId || typeof msg.runId !== 'string' || msg.runId !== game.runId) return;
      if (msg.type === OUTBOUND.QUIZ_PARTY_INTENT) current.onPartyIntent(msg.gameId, msg.runId, msg.pick);
      if (msg.type === OUTBOUND.QUIZ_EXIT) current.onExit(msg.gameId, msg.runId);
      if (msg.type === OUTBOUND.QUIZ_PARTY_LAYER && typeof msg.open === 'boolean') {
        openLayer.current = msg.open ? { gameId: msg.gameId, runId: msg.runId } : null;
      }
      return;
    }
    const { onBest, onRun, onRunEnd, onPlayAgain, onExit } = current;
    switch (msg?.type) {
      case OUTBOUND.QUIZ_BEST:
        if (typeof msg.mode === 'string' && typeof msg.total === 'number') onBest(msg.mode, msg.total, typeof msg.board === 'string' ? msg.board : undefined);
        break;
      case OUTBOUND.QUIZ_RUN:
        if (msg.body && Array.isArray(msg.body.rounds)) onRun(msg.body);
        break;
      case OUTBOUND.QUIZ_RUN_END:
        solo.current?.finish();
        onRunEnd();
        break;
      case OUTBOUND.QUIZ_SHARE:
        if (typeof msg.message === 'string') Share.share({ message: msg.message }).catch(() => {});
        break;
      case OUTBOUND.QUIZ_PLAY_AGAIN:
        onPlayAgain().catch(() => {}).then(() => {
          if (attempt !== attemptRef.current || !readyRef.current || !webRef.current) return;
          send({ type: INBOUND.QUIZ_RESUME });
          solo.current?.replay();
        });
        break;
      case OUTBOUND.QUIZ_EXIT:
        onExit();
        break;
    }
  }, [attempt, send]);

  if (status === 'failed') {
    return (
      <View style={styles.center}>
        <Text maxFontSizeMultiplier={GAME_HUD_MAX_FONT_MULT} style={styles.failText}>{t('error')}</Text>
        <Pressable
          style={styles.retry}
          onPress={revive}
        >
          <Text maxFontSizeMultiplier={GAME_HUD_MAX_FONT_MULT} style={styles.retryText}>{t('retry')}</Text>
        </Pressable>
      </View>
    );
  }

  return (
    <View style={styles.fill}>
      <WebView
        key={attempt}
        ref={webRef}
        // A real https origin for the page (its blob worker, storage and fetches).
        source={source}
        originWhitelist={['*']}
        onMessage={onMessage}
        onError={() => { if (attempt === attemptRef.current) fail(); }}
        // The OS killed the page's process (WebGL in the background, low
        // memory): load it again; the new page gets INIT and starts a new run.
        onContentProcessDidTerminate={() => { if (attempt === attemptRef.current) revive(); }}
        onRenderProcessGone={() => { if (attempt === attemptRef.current) revive(); }}
        style={styles.web}
        // Keep a held pan from invoking the iOS text selection loupe.
        textInteractionEnabled={false}
        scrollEnabled={false}
        bounces={false}
        overScrollMode="never"
        javaScriptEnabled
        webviewDebuggingEnabled={__DEV__}
        domStorageEnabled
        setSupportMultipleWindows={false}
        // The globe is WebGL.
        androidLayerType="hardware"
        // The kit pads its own chrome with env(safe-area-inset-*).
        contentInsetAdjustmentBehavior="never"
        // The kit's tones are Web Audio; let its context start without a tap.
        mediaPlaybackRequiresUserAction={false}
        {...(Platform.OS === 'ios' ? { allowsInlineMediaPlayback: true } : {})}
      />
      {status === 'loading' && (party || slowLoad) && (
        <View style={[styles.fill, styles.center]} pointerEvents="none">
          <ActivityIndicator size="large" color="#7cc4a0" />
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: StyleSheet.absoluteFill,
  web: { flex: 1, backgroundColor: 'transparent' },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 16 },
  failText: { color: colors.white, fontFamily: 'Lexend-Medium', fontSize: 16 },
  retry: { paddingVertical: 10, paddingHorizontal: 22, borderRadius: 12, backgroundColor: colors.primary },
  retryText: { color: colors.white, fontFamily: 'Lexend-SemiBold', fontSize: 16 },
});
