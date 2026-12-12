// Infolinks slots wait for the same first-interaction gate as RAMP
// (headContent.js) before they load anything.
let unlocked = false;
const waiters = new Set();

export function unlockInfolinks() {
  if (unlocked) return;
  unlocked = true;
  waiters.forEach((fn) => fn());
  waiters.clear();
}

// Runs fn once the gate opens (now, if it already has). Returns an unsubscribe.
export function onInfolinksUnlocked(fn) {
  if (unlocked) {
    fn();
    return () => {};
  }
  waiters.add(fn);
  return () => waiters.delete(fn);
}

// Opens the connection and fetches the loader ahead of the first slot, which
// otherwise starts from nothing after the gate opens. Runs nothing.
export function preloadInfolinks() {
  if (typeof document === "undefined" || document.getElementById("il-preload")) return;
  const connect = document.createElement("link");
  connect.rel = "preconnect";
  connect.href = "https://resources.infolinks.com";
  const loader = document.createElement("link");
  loader.id = "il-preload";
  loader.rel = "prefetch";
  loader.href = "https://resources.infolinks.com/js/infolinks_main.js";
  document.head.append(connect, loader);
}
