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
