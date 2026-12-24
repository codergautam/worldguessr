// Runs inside Google's Maps Embed iframe (MAIN world, document_start), which
// WorldGuessr's page cannot reach across origins. WorldGuessr sets
// `#wg-road-labels=hidden|shown` on the embed src; this script turns the
// panorama's road labels and address box off and on to match. A hash-only
// change does not reload the frame, so it is followed live via hashchange.
// It also reports the heading to top-compass.js, and turns the view north on N
// and down at the road on NN, as WorldGuessr's own viewer does in No Move.
// It hides Google's motion-tracking button (the phone icon) as well. The popup
// can switch the N keys and the hidden button off (see settings.js).
(() => {
  "use strict";
  if (window.top === window) return;

  // The embed URL pattern matches every site using Google embeds. Only act
  // when the direct parent is WorldGuessr (Firefox lacks ancestorOrigins).
  const parentOrigin = location.ancestorOrigins?.[0] ?? document.referrer;
  if (!isWorldGuessr(parentOrigin)) return;

  function isWorldGuessr(origin) {
    try {
      const host = new URL(origin).hostname;
      return host === "worldguessr.com" || host.endsWith(".worldguessr.com") || host === "localhost" || host === "127.0.0.1";
    } catch {
      return false;
    }
  }

  const KEYS = ["showRoadLabels", "addressControl", "motionTrackingControl"];
  const wrappedCtors = new WeakSet();
  const appliers = [];
  let hidden = false;
  const featureOff = (feature) => (document.documentElement.dataset.wgAddonsOff ?? "").split(" ").includes(feature);
  const forcedOff = (key) => (key === "motionTrackingControl" ? !featureOff("hideMotionButton") : hidden);

  const style = document.createElement("style");
  style.textContent = "html[data-wg-hide-labels] :is(.gm-iv-address,.gm-iv-address-description,.gm-iv-address-link){display:none!important}";
  (document.head || document.documentElement).appendChild(style);

  function sync() {
    hidden = new URLSearchParams(location.hash.slice(1)).get("wg-road-labels") === "hidden";
    document.documentElement.toggleAttribute("data-wg-hide-labels", hidden);
    for (const apply of appliers) apply();
  }
  sync();
  window.addEventListener("hashchange", sync);
  new MutationObserver(sync).observe(document.documentElement, { attributeFilter: ["data-wg-addons-off"] });

  // Remembers what Google asked for so showing them again restores it.
  function track(panorama, initial) {
    const set = panorama.set;
    const setOptions = panorama.setOptions;
    const wanted = {
      showRoadLabels: initial.showRoadLabels ?? true,
      addressControl: initial.addressControl,
      motionTrackingControl: initial.motionTrackingControl ?? true,
    };
    panorama.set = function (key, value) {
      if (!KEYS.includes(key)) return set.call(this, key, value);
      wanted[key] = value;
      return set.call(this, key, forcedOff(key) ? false : value);
    };
    panorama.setOptions = function (opts) {
      const next = { ...opts };
      for (const key of KEYS) {
        if (!(key in next)) continue;
        wanted[key] = next[key];
        if (forcedOff(key)) next[key] = false;
      }
      return setOptions.call(this, next);
    };
    follow(panorama);
    appliers.push(() => {
      for (const key of KEYS) set.call(panorama, key, forcedOff(key) ? false : wanted[key]);
    });
    return panorama;
  }

  let current = null;
  let turn = 0;
  let northPressed = false;

  const report = (heading) => window.parent.postMessage({ type: "wg-addons-heading", heading }, new URL(parentOrigin).origin);
  // A new panorama is loading: drop the last one's heading.
  report(null);

  function follow(panorama) {
    current = panorama;
    const send = () => {
      const heading = panorama.getPov()?.heading;
      if (current === panorama && Number.isFinite(heading)) report(heading);
    };
    panorama.addListener("pov_changed", send);
    send();
  }

  function pressNorth() {
    if (!current || featureOff("northKey")) return;
    // The second N counts at any speed, as long as the view has not turned away.
    const down = northPressed && (turn !== 0 || Math.abs(fromNorth(current.getPov().heading)) < 0.5);
    northPressed = true;
    turnTo(down ? -90 : null);
  }

  const fromNorth = (heading) => ((heading + 180) % 360 + 360) % 360 - 180;

  function stopTurn() {
    cancelAnimationFrame(turn);
    turn = 0;
  }

  // Eases to north the short way round; a null pitch keeps the current one.
  function turnTo(targetPitch) {
    stopTurn();
    const panorama = current;
    let last = performance.now();
    const step = (now) => {
      const k = 1 - Math.exp(-Math.max(0, now - last) / 130);
      last = now;
      const pov = panorama.getPov();
      const offset = fromNorth(pov.heading);
      const drop = targetPitch === null ? 0 : pov.pitch - targetPitch;
      if (Math.abs(offset) < 0.05 && Math.abs(drop) < 0.05) {
        panorama.setPov({ heading: 0, pitch: targetPitch ?? pov.pitch });
        turn = 0;
        return;
      }
      panorama.setPov({ heading: offset * (1 - k), pitch: pov.pitch - drop * k });
      turn = requestAnimationFrame(step);
    };
    turn = requestAnimationFrame(step);
  }

  // Dragging or the arrow keys take the view back.
  window.addEventListener("pointerdown", stopTurn, true);
  window.addEventListener("keydown", (event) => {
    if (event.key.startsWith("Arrow")) stopTurn();
    if (event.key.toLowerCase() !== "n" || event.repeat || event.ctrlKey || event.metaKey || event.altKey) return;
    pressNorth();
  }, true);
  window.addEventListener("message", (event) => {
    if (event.source === window.parent && isWorldGuessr(event.origin) && event.data?.type === "wg-addons-north") pressNorth();
  });

  // Google assigns window.google and then google.maps.StreetViewPanorama
  // after this script runs; trap each level (wrapping any value already
  // there) so the constructor is wrapped however the objects arrive.
  function trap(object, key, wrap) {
    let value = object[key];
    if (value !== undefined) value = wrap(value);
    Object.defineProperty(object, key, {
      configurable: true,
      get: () => value,
      set: (next) => { value = wrap(next); },
    });
  }

  trap(window, "google", (google) => {
    if (google && typeof google === "object") {
      trap(google, "maps", (maps) => {
        if (maps && typeof maps === "object") trap(maps, "StreetViewPanorama", wrapConstructor);
        return maps;
      });
    }
    return google;
  });

  function wrapConstructor(Ctor) {
    if (typeof Ctor !== "function" || wrappedCtors.has(Ctor)) return Ctor;
    const wrapped = new Proxy(Ctor, {
      construct(target, args, newTarget) {
        const initial = args[1] || {};
        const next = [...args];
        next[1] = { ...initial };
        for (const key of KEYS) if (forcedOff(key)) next[1][key] = false;
        return track(Reflect.construct(target, next, newTarget), initial);
      },
    });
    wrappedCtors.add(wrapped);
    return wrapped;
  }
})();
