// US desktop split test: Infolinks vs Playwire in the same banner slots.
// Each eligible player is assigned once (localStorage) and keeps the arm, so
// revenue per session can be compared between the two halves. Everyone else
// stays on Playwire. US is read from the browser's time zone (no geo call);
// a few VPN or travel cases land in the wrong group, which is fine for a
// split test.
import { loadRampScript, preloadRampScript } from "./playwire";
import { preloadInfolinks, unlockInfolinks } from "./infolinks";

const KEY = "wg_ad_arm";
const US_TIME_ZONE =
  /^(America\/(New_York|Chicago|Denver|Los_Angeles|Phoenix|Anchorage|Detroit|Boise|Juneau|Sitka|Yakutat|Nome|Adak|Metlakatla|Menominee|Indiana\/.+|Kentucky\/.+|North_Dakota\/.+)|Pacific\/Honolulu)$/;

let arm = null;

function isEligible() {
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || "";
  const ua = navigator.userAgent;
  const mobile =
    /mobi|android|iphone|ipad/i.test(ua) ||
    // iPadOS reports itself as a Mac.
    (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  return US_TIME_ZONE.test(tz) && !mobile;
}

// "infolinks" or "playwire". Client only.
export function getAdArm() {
  if (arm) return arm;
  arm = "playwire";
  try {
    let stored = localStorage.getItem(KEY);
    if (stored !== "infolinks" && stored !== "playwire") {
      if (!isEligible()) return arm;
      stored = Math.random() < 0.5 ? "infolinks" : "playwire";
      localStorage.setItem(KEY, stored);
    }
    arm = stored;
    // Only test players carry the property, so GA4 can split sessions by it.
    if (typeof window.gtag === "function") {
      window.gtag("set", "user_properties", { ad_arm: arm });
    }
  } catch (e) {}
  return arm;
}

// The ad stack starts once headContent's gate has opened AND an ad slot
// exists or is about to. A new player's tutorial shows no ads, so nothing
// runs while they read the welcome screen and play round 1; the stack starts
// at their first guess (adSlotComing), in time for their first slot. The
// Infolinks arm never loads RAMP at all.
let gateOpen = false;
let slotSeen = false;

function start() {
  if (getAdArm() === "infolinks") unlockInfolinks();
  else loadRampScript();
}

export function loadAdStack() {
  gateOpen = true;
  if (slotSeen) start();
}

// Runs once the page has loaded and gone idle. Network only for Playwire:
// the bytes are there when the stack does start. The Infolinks arm also
// opens its gate here, with no interaction: its slot is one small frame
// (no stall over 26ms measured) and its own chain takes seconds to fill.
export function preloadAdStack() {
  if (getAdArm() === "infolinks") {
    preloadInfolinks();
    loadAdStack();
  } else preloadRampScript();
}

// Called by every banner slot when it mounts.
export function noteAdSlot() {
  if (slotSeen) return;
  slotSeen = true;
  if (gateOpen) start();
}

// A slot will mount soon (a new player guessed, or skipped the tutorial).
// Idle, so the stack never boots inside the tap that triggered it.
export function adSlotComing() {
  if (slotSeen) return;
  if ("requestIdleCallback" in window) window.requestIdleCallback(noteAdSlot, { timeout: 2000 });
  else setTimeout(noteAdSlot, 200);
}
