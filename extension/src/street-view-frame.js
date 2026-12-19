// Runs inside Google's Maps Embed iframe (MAIN world, document_start), which
// WorldGuessr's page cannot reach across origins. WorldGuessr sets
// `#wg-road-labels=hidden|shown` on the embed src; this script turns the
// panorama's road labels and address box off and on to match. A hash-only
// change does not reload the frame, so it is followed live via hashchange.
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

  const KEYS = ["showRoadLabels", "addressControl"];
  const wrappedCtors = new WeakSet();
  const appliers = [];
  let hidden = false;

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

  // Remembers what Google asked for so showing labels again restores it.
  function track(panorama, initial) {
    const set = panorama.set;
    const setOptions = panorama.setOptions;
    const wanted = { showRoadLabels: initial.showRoadLabels ?? true, addressControl: initial.addressControl };
    panorama.set = function (key, value) {
      if (!KEYS.includes(key)) return set.call(this, key, value);
      wanted[key] = value;
      return set.call(this, key, hidden ? false : value);
    };
    panorama.setOptions = function (opts) {
      const next = { ...opts };
      for (const key of KEYS) {
        if (!(key in next)) continue;
        wanted[key] = next[key];
        if (hidden) next[key] = false;
      }
      return setOptions.call(this, next);
    };
    appliers.push(() => {
      for (const key of KEYS) set.call(panorama, key, hidden ? false : wanted[key]);
    });
    return panorama;
  }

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
        if (hidden) next[1] = { ...initial, showRoadLabels: false, addressControl: false };
        return track(Reflect.construct(target, next, newTarget), initial);
      },
    });
    wrappedCtors.add(wrapped);
    return wrapped;
  }
})();
