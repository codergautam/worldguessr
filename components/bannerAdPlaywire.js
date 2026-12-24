import { memo, useEffect, useRef, useState } from "react";
import { rampQue, sweepVideoUnits } from "./utils/playwire";
import sendEvent from "./utils/sendEvent";
import { bindBackfill, sendDelivery } from "./utils/bannerDelivery";
import { campaignModes, startDirect } from "./utils/directBanner";
import getPlatform from "./utils/getPlatform";

// Nitro-style slot lifecycle: WE pick the creative size client-side from
// viewport fit and mount/unmount per screen — RAMP's device detection is
// not used. CK (Aug 3, second config): selector
// targeting removed, selectorId is the only binding, and each size is its
// own unit, all-devices:
const UNIT_FOR_SIZE = {
  "320x50": "standard_iab_head1",
  "728x90": "standard_iab_head2",
  "300x250": "standard_iab_cntr1",
};

// Hard-won rules from the Aug 2-3 integration saga — the "why" behind this
// file's minimalism. Break them and ads go permanently blank:
//
// 1. NEVER call destroyUnits, and NEVER clear the container's innerHTML in
//    cleanup. Each mount declares the full layout with spaAds; RAMP's own
//    internal destroy+re-init handles whatever ran before. Manual teardown
//    poisoned later re-inits of the destroyed unit (tag created, no fetch,
//    blank forever).
// 2. NO manual googletag/triggerRefresh calls — CK explicitly (Aug 3):
//    manual refreshes "can cause issues", remove them. The units' Auto/30s
//    refresh is config-side. If fetching or refreshing ever breaks again,
//    it's a CONFIG problem — the Aug 3 stall's root cause was a lazyLoad
//    rule on cntr1 that waited for a SCROLL event (a full-screen game never
//    scrolls); CK removed it. Report to CK, do not re-add workarounds.
// 3. Injection ids are per-DECLARE (`selectorId-<n>`, stamped on the live
//    div right before each spaAds): pageos can cache the container element
//    it resolved for an id, and ANY re-declare reusing an id — a remount,
//    OR the same instance flipping size after a null-render spell — can
//    land the new tag in a stale/detached div. Minting the id inside the
//    declare itself covers every path. Cheap, keep it.

// Largest type that fits: width within 90% of the screen, height within
// vertThresh of it. Later entries win — order sizes smallest → largest.
export function findAdType(screenW, screenH, types, vertThresh) {
  let type = 0;
  for (let i = 0; i < types.length; i++) {
    if (types[i][0] <= screenW * 0.9 && types[i][1] <= screenH * vertThresh) {
      type = i;
    }
  }

  if (types[type][0] > screenW || types[type][1] > screenH * vertThresh)
    return -1;

  return type;
}

// In-game slot (singleplayer and the multiplayer queue → game slot): the
// 728x90 wherever it fits, but a desktop window under 720px tall takes the
// 320x50 so the banner covers less of the panorama. Windows too narrow for
// the 728 keep no in-game banner, so phones are unchanged.
const IN_GAME_LEADERBOARD = [[728, 90]];
const IN_GAME_SHORT = [[320, 50]];
const IN_GAME_SHORT_BELOW_H = 720;
export function inGameAdTypes(screenW, screenH) {
  return screenH < IN_GAME_SHORT_BELOW_H &&
    findAdType(screenW, screenH, IN_GAME_LEADERBOARD, 0.3) !== -1
    ? IN_GAME_SHORT
    : IN_GAME_LEADERBOARD;
}

let mountSeq = 0;
let startedGame = false;

function PlaywireAd({
  types,          // [[w,h], ...] — must all exist in UNIT_FOR_SIZE
  selectorId,     // base for the per-mount injection id
  vertThresh = 0.3,
  screenW,
  screenH,
  showAdvertisementText = true,
  allowBackfill = false,
}) {
  const [isClient, setIsClient] = useState(false); // false | true | "debug"
  const adDivRef = useRef(null);
  const fallbackRef = useRef(null);

  useEffect(() => {
    // ?pwtest forces real injection on localhost (wiring checks through a
    // tunnel / against house ads without deploying).
    const debug =
      window.location.hostname === "localhost" &&
      !window.location.search.includes("pwtest");
    setIsClient(debug ? "debug" : true);
  }, []);

  const typeIdx = findAdType(screenW, screenH, types, vertThresh);
  const size = typeIdx === -1 ? null : types[typeIdx];
  const sizeKey = size?.join("x");
  const unitType = UNIT_FOR_SIZE[sizeKey];

  useEffect(() => {
    if (selectorId === "pw-game-ad" && allowBackfill) startedGame = true;
  }, [selectorId, allowBackfill]);

  useEffect(() => {
    if (!unitType || !isClient || isClient === "debug") return;

    // The call runs through ramp.que, which can fire long after mount (the
    // stack loads on first interaction) — a slot that unmounted or resized
    // to a different unit in the meantime must not declare a stale layout.
    let alive = true, unbind, stopDirect, cancelSweep;
    const site = getPlatform() === "worldguessr" && window.top === window.self;
    const game = selectorId === "pw-game-ad";
    const rotation = { trackOnly: !game };
    if (site) campaignModes();

    const cancelDeclare = rampQue(() => {
      if (!alive || !adDivRef.current) return;
      // A missing or incompatible event API must never interrupt spaAds.
      try {
        if (site && (game || (selectorId === "pw-home-ad" && startedGame)) && fallbackRef.current) {
          const gpt = window.googletag ||= {};
          (gpt.cmd ||= []).push(() => {
            if (!alive || !adDivRef.current || !fallbackRef.current) return;
            try {
              const send = async (action, data) => {
                if (sizeKey === "320x50" && action === "blank" && !(await campaignModes())?.[sizeKey]) return;
                return sendDelivery(action, data);
              };
              unbind = bindBackfill(adDivRef.current, fallbackRef.current, gpt.pubads(), window.ramp, send, sizeKey, rotation);
            } catch (e) {}
          });
        }
      } catch (e) {}
      const makeUnit = () => {
        // Fresh id per declare, stamped on the live div first (header
        // rule 3) — pageos then resolves the id to THIS element, never a
        // cached stale one.
        const injectionId = `${selectorId}-${++mountSeq}`;
        adDivRef.current.id = injectionId;
        sendEvent(`ad_request_${sizeKey}_${unitType}`);
        return { type: unitType, selectorId: injectionId };
      };
      const normal = () => {
        if (!alive || !adDivRef.current) return;
        try {
          window.ramp.spaAds({ ads: [makeUnit()], countPageview: false });
          cancelSweep = sweepVideoUnits();
        } catch (e) {}
      };
      const eligible = () => alive && (game ? adDivRef.current?.dataset.backfill === "yes"
        : selectorId === "pw-home-ad" && startedGame);
      if (!site || (!game && !eligible()) || !fallbackRef.current) return normal();
      stopDirect = startDirect({ container: adDivRef.current, host: fallbackRef.current,
        ramp: window.ramp, size: sizeKey, eligible, makeUnit, normal, rotation });
    });

    return () => {
      alive = false;
      stopDirect?.();
      try { unbind?.(); } catch (e) {}
      cancelDeclare();
      cancelSweep?.();
    };
  }, [unitType, sizeKey, isClient, selectorId]);

  if (!size || !unitType || !isClient) return null;

  // The in-game slot is pulled up 10px for Playwire's label strip
  // (.topAdFixed in globals.scss). A campaign image has no strip, so it sits
  // 10px lower, and the slot is 10px taller to hold it.
  const labelStrip = isClient === true && selectorId === "pw-game-ad" ? 10 : 0;

  return (
    <div
      className={`playwire-ad-slot${isClient === "debug" ? " pw-debug" : ""}`}
      data-width={size[0]}
      style={{
        position: "relative",
        display: "inline-block",
        height: size[1] + labelStrip,
      }}
    >
      {showAdvertisementText && (
        <span
          style={{
            position: "absolute",
            top: "-24px",
            left: "0px",
            padding: "0 5px",
            fontSize: "18px",
            fontWeight: "bold",
          }}
        >
          Advertisement
        </span>
      )}
      {/* key={unitType}: a size flip tears the old injection div (and the
          previous creative's iframe) out of the DOM instead of stacking the
          new tag beside it — same sanctioned teardown as a screen change.
          The id lands imperatively in the effect, per declare. */}
      <div
        key={unitType}
        style={{
          backgroundColor: `rgba(0,0,0,${isClient === "debug" ? 0.5 : 0})`,
          height: size[1],
          width: size[0],
          textAlign: "center",
          position: "relative",
        }}
        ref={adDivRef}
        data-backfill={allowBackfill ? "yes" : "no"}
      >
        {isClient === "debug" && (
          <div
            style={{
              position: "absolute",
              bottom: "10px",
              left: "0",
              width: "100%",
              color: "white",
              zIndex: 2,
              backgroundColor: `rgba(0, 0, 0, 0.5)`,
            }}
          >
            <h3>Banner Ad Here (Playwire)</h3>
            <p style={{ fontSize: "0.8em" }}>
              {size[0]}x{size[1]}
            </p>
            <p style={{ fontSize: "0.6em" }}>Unit: {unitType}</p>
          </div>
        )}
      </div>
      {isClient === true &&
        <div ref={fallbackRef} style={{ position: "absolute", top: labelStrip,
          left: 0, width: size[0], height: size[1], pointerEvents: "none" }} />}
    </div>
  );
}

// gameUI re-renders constantly during play (timers, HUD state) with this
// slot in its tree; every prop is a scalar except `types`, a fresh array
// literal each parent render — compare its entries, not its identity, so
// the ad subtree drops out of every gameplay commit entirely.
export function propsEqual(a, b) {
  if (
    a.selectorId !== b.selectorId ||
    a.allowBackfill !== b.allowBackfill ||
    a.screenW !== b.screenW ||
    a.screenH !== b.screenH ||
    a.vertThresh !== b.vertThresh ||
    a.showAdvertisementText !== b.showAdvertisementText
  )
    return false;
  if (a.types === b.types) return true;
  if (!a.types || !b.types || a.types.length !== b.types.length) return false;
  for (let i = 0; i < a.types.length; i++) {
    if (a.types[i][0] !== b.types[i][0] || a.types[i][1] !== b.types[i][1])
      return false;
  }
  return true;
}

export default memo(PlaywireAd, propsEqual);
