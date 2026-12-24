// Runs on WorldGuessr tabs. Draws a compass strip along the top of the
// panorama, and passes N on to Google's frame when the page has the focus.
//
// The heading comes from whichever Street View is on screen: Google's embed
// (Moving) reports it through street-view-frame.js, and WorldGuessr's own
// viewer (No Move, NMPZ) already draws it on the needle in the corner.
(() => {
  "use strict";
  const PX_PER_DEGREE = 3;
  const TOP = 10;
  const GAP = 8;
  // Everything WorldGuessr pins to the top. The strip takes the first free
  // row at the top centre, so it never covers a timer, a health bar or an ad.
  const OBSTACLES = [
    ".navbar:not(.hidden) .navbar__title", ".navbar:not(.hidden) button", "#playerCnt", ".navbar__right > *",
    ".timer.shown", ".health-bar-container", ".multiplayerLeaderboard",
  ].join(",");
  // Space for an ad is kept while it loads, so the strip does not jump when it
  // arrives. With an ad blocker none will, so only an ad on screen counts.
  const AD_SPACE = ".topAdFixed :is(div, iframe, a, img)";
  const AD_ON_SCREEN = ".topAdFixed :is(iframe, img)";
  let adsBlocked = false;
  window.addEventListener("error", ({ target }) => {
    if (target?.tagName === "SCRIPT" && /^https:\/\/cdn\.intergient\.com\//.test(target.src)) adsBlocked = true;
  }, true);

  const style = document.createElement("style");
  style.textContent = `
    #wg-addons-compass {
      position: fixed; z-index: 100; top: ${TOP}px; left: 50%;
      width: min(440px, calc(100vw - 24px)); height: 40px; margin: 0;
      transform: translateX(-50%); overflow: hidden; border-radius: 20px;
      background: rgba(0, 0, 0, 0.75); color: #fff;
      font: 700 20px/1 Lexend, sans-serif; user-select: none; pointer-events: none;
      opacity: 0; transition: opacity 0.2s ease-out;
    }
    #wg-addons-compass[data-shown] { opacity: 1; }
    #wg-addons-compass .wgc-window {
      position: absolute; inset: 0;
      -webkit-mask-image: linear-gradient(90deg, transparent, #000 12%, #000 88%, transparent);
      mask-image: linear-gradient(90deg, transparent, #000 12%, #000 88%, transparent);
    }
    #wg-addons-compass .wgc-track { position: absolute; top: 0; left: 50%; height: 100%; will-change: transform; }
    #wg-addons-compass .wgc-mark { position: absolute; top: 0; height: 100%; display: flex; align-items: center; transform: translateX(-50%); }
    #wg-addons-compass .wgc-tick { width: 2px; height: 10px; border-radius: 1px; background: rgba(255, 255, 255, 0.65); }
    #wg-addons-compass .wgc-minor { font-size: 15px; }
    #wg-addons-compass .wgc-north { color: #ff6b5e; }
    #wg-addons-compass .wgc-pointer {
      position: absolute; top: 0; left: 50%; margin-left: -6px;
      border: 6px solid transparent; border-top: 7px solid #fff; border-bottom: 0;
    }
  `;

  const div = (className, text) => {
    const el = document.createElement("div");
    el.className = className;
    if (text) el.textContent = text;
    return el;
  };
  const strip = div("");
  strip.id = "wg-addons-compass";
  strip.setAttribute("aria-hidden", "true");
  const track = div("wgc-track");
  const NAMES = { 0: "N", 45: "NE", 90: "E", 135: "SE", 180: "S", 225: "SW", 270: "W", 315: "NW" };
  // One full turn plus a half on each side, so no heading reaches an end.
  for (let degrees = -180; degrees <= 540; degrees += 15) {
    const bearing = (degrees + 360) % 360;
    const name = NAMES[bearing];
    const kind = !name ? "wgc-tick" : bearing === 0 ? "wgc-north" : name.length === 2 ? "wgc-minor" : "wgc-major";
    const mark = div("wgc-mark");
    mark.style.left = `${degrees * PX_PER_DEGREE}px`;
    mark.append(div(kind, name));
    track.append(mark);
  }
  const compassWindow = div("wgc-window");
  compassWindow.append(track);
  strip.append(compassWindow, div("wgc-pointer"));

  const off = (feature) => (document.documentElement.dataset.wgAddonsOff ?? feature).split(" ").includes(feature);

  let frameHeading = null;
  let drawn = null;
  let frameCount = 0;

  const streetView = () => document.getElementById("streetview");
  const visible = (view) => !view.classList.contains("hidden") && !view.classList.contains("sv-idle");
  // Blink covers the panorama between looks; the heading must stay covered too.
  const blinkCovered = () => document.querySelector(".blink-veil")?.style.opacity === "1";

  function readHeading() {
    const view = streetView();
    if (!view || !visible(view)) return null;
    if (view.tagName === "IFRAME") return blinkCovered() ? null : frameHeading;
    const needle = document.querySelector(".sv-compass:not(.sv-compass--hidden) .sv-compass__face g");
    const turn = /rotate\((-?[\d.]+)/.exec(needle?.getAttribute("transform") || "");
    return turn ? -Number(turn[1]) : null;
  }

  function place() {
    const { left, right, height } = strip.getBoundingClientRect();
    const taken = [...document.querySelectorAll(`${OBSTACLES},${adsBlocked ? AD_ON_SCREEN : AD_SPACE}`)]
      .map((el) => el.getBoundingClientRect())
      .filter((r) => r.width && r.height && r.right > left - GAP && r.left < right + GAP)
      .sort((a, b) => a.top - b.top);
    let top = TOP;
    for (const r of taken) {
      if (r.top < top + height + GAP && r.bottom + GAP > top) top = r.bottom + GAP;
    }
    strip.style.top = `${Math.round(top)}px`;
  }

  function draw() {
    requestAnimationFrame(draw);
    const heading = off("topCompass") ? null : readHeading();
    const shown = heading !== null;
    if (shown !== strip.hasAttribute("data-shown")) {
      strip.toggleAttribute("data-shown", shown);
      frameCount = 0;
    }
    if (!shown) return;
    if (frameCount++ % 15 === 0) place();
    if (heading === drawn) return;
    drawn = heading;
    const bearing = ((heading % 360) + 360) % 360;
    track.style.transform = `translateX(${-bearing * PX_PER_DEGREE}px)`;
  }

  window.addEventListener("message", (event) => {
    const view = streetView();
    if (view?.tagName !== "IFRAME" || event.source !== view.contentWindow) return;
    if (event.data?.type === "wg-addons-heading") frameHeading = event.data.heading;
  });

  // Opening WorldGuessr's chat or pressing Send leaves the focus outside its
  // text box, so N waits until the player clicks away from an open chat.
  let clickedChat = false;
  window.addEventListener("pointerdown", (event) => {
    clickedChat = !!event.target.closest?.(".gameChatParent");
  }, true);

  window.addEventListener("keydown", (event) => {
    if (event.key?.toLowerCase() !== "n" || event.repeat || event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.target.closest?.("input, textarea, select, [contenteditable]")) return;
    if (clickedChat && document.querySelector(".chatPanel")) return;
    const view = streetView();
    if (view?.tagName !== "IFRAME" || !visible(view) || blinkCovered()) return;
    view.contentWindow.postMessage({ type: "wg-addons-north" }, "https://www.google.com");
  });

  document.addEventListener("DOMContentLoaded", () => {
    document.head.append(style);
    document.body.append(strip);
    draw();
  });
})();
