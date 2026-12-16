// Multiplayer results arrive before the server writes the game into the
// player's history (ws Game.js sendStatsSaved). A profile focused in between
// waits for the server's statsSaved message instead of drawing its graphs
// without the game. The timeout only covers a lost message.
const SAVE_WAIT_MS = 10000;
let pending: { promise: Promise<void>; resolve: () => void; timer: ReturnType<typeof setTimeout> } | null = null;

// Called when a multiplayer game this client is in reaches its end state.
export function markStatsPending() {
  if (pending) return;
  let resolve = () => {};
  const promise = new Promise<void>((r) => { resolve = r; });
  const timer = setTimeout(() => {
    if (pending?.promise === promise) pending = null;
    resolve();
  }, SAVE_WAIT_MS);
  pending = { promise, resolve, timer };
}

// Called on the server's statsSaved message.
export function markStatsSaved() {
  if (!pending) return;
  clearTimeout(pending.timer);
  pending.resolve();
  pending = null;
}

// Resolves once the last game's save is written, or null when none is pending.
export function pendingStatsSave(): Promise<void> | null {
  return pending?.promise ?? null;
}
