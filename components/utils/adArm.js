import { loadRampScript, preloadRampScript } from "./playwire";

// Wait for both the interaction gate and the first slot so a new player's
// tutorial stays ad-free until the first guess.
let gateOpen = false;
let slotSeen = false;

export function loadAdStack() {
  gateOpen = true;
  if (slotSeen) loadRampScript();
}

export function preloadAdStack() {
  preloadRampScript();
}

// Called by every banner slot when it mounts.
export function noteAdSlot() {
  if (slotSeen) return;
  slotSeen = true;
  if (gateOpen) loadRampScript();
}

// A slot will mount soon (a new player guessed, or skipped the tutorial).
// Idle, so the stack never boots inside the tap that triggered it.
export function adSlotComing() {
  if (slotSeen) return;
  if ("requestIdleCallback" in window) window.requestIdleCallback(noteAdSlot, { timeout: 2000 });
  else setTimeout(noteAdSlot, 200);
}
