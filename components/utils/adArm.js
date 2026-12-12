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

// Called from headContent's first-interaction gate in place of the RAMP
// loader: the Infolinks arm never loads RAMP at all.
export function loadAdStack() {
  if (getAdArm() === "infolinks") unlockInfolinks();
  else loadRampScript();
}

export function preloadAdStack() {
  if (getAdArm() === "infolinks") preloadInfolinks();
  else preloadRampScript();
}
