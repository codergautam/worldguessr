import { memo, useEffect, useState } from "react";
import { findAdType, propsEqual } from "./bannerAdPlaywire";
import { onInfolinksUnlocked } from "./utils/infolinks";
import sendEvent from "./utils/sendEvent";

// Same slots, sizes and mount/unmount lifecycle as PlaywireAd. Infolinks'
// loader runs once per window and has no API for slots added later, so each
// slot is its own same-origin iframe (public/infolinks-slot.html) running the
// tag for that one slot: mounting loads a fresh ad, unmounting removes it.
//
// Refresh matches Playwire's config (30s, only while the tab is visible) by
// reloading the iframe. Infolinks asks to be told about refresh before it
// runs live.
const REFRESH_MS = 30 * 1000;

// Infolinks serves this account InArticle only, on desktop in these sizes.
const isServed = ([w, h]) => (w === 728 && h === 90) || (w === 300 && h === 250);
// InArticle leaves the slot empty unless its frame is taller than the ad
// (20px is enough, measured). The box below clips the spare height.
const FRAME_SPARE = 40;

function InfolinksAd({ types, vertThresh = 0.3, screenW, screenH, showAdvertisementText = true }) {
  const [isClient, setIsClient] = useState(false); // false | true | "debug"
  const [unlocked, setUnlocked] = useState(false);
  const [load, setLoad] = useState(0);

  useEffect(() => {
    // ?iltest forces the real tag on localhost.
    const debug =
      window.location.hostname === "localhost" &&
      !window.location.search.includes("iltest");
    setIsClient(debug ? "debug" : true);
    return onInfolinksUnlocked(() => setUnlocked(true));
  }, []);

  const served = types.filter(isServed);
  const typeIdx = served.length ? findAdType(screenW, screenH, served, vertThresh) : -1;
  const size = typeIdx === -1 ? null : served[typeIdx];
  const w = size?.[0];
  const h = size?.[1];
  const live = isClient === true && unlocked && !!size;

  useEffect(() => {
    if (!live) return;
    sendEvent(`ad_request_${w}x${h}_infolinks`);
    const id = setInterval(() => {
      if (document.visibilityState === "visible") setLoad((n) => n + 1);
    }, REFRESH_MS);
    return () => clearInterval(id);
  }, [live, w, h]);

  if (!size || !isClient) return null;

  return (
    <div
      className="infolinks-ad-slot"
      style={{ position: "relative", display: "inline-block" }}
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
      <div
        style={{
          backgroundColor: `rgba(0,0,0,${isClient === "debug" ? 0.5 : 0})`,
          height: h,
          width: w,
          textAlign: "center",
          position: "relative",
          overflow: "hidden",
        }}
      >
        {live && (
          <iframe
            key={`${w}x${h}-${load}`}
            src={`/infolinks-slot.html?w=${w}&h=${h}`}
            width={w}
            height={h + FRAME_SPARE}
            title="Advertisement"
            scrolling="no"
            style={{ border: 0, display: "block", background: "transparent" }}
          />
        )}
        {isClient === "debug" && (
          <div
            style={{
              position: "absolute",
              bottom: "10px",
              left: "0",
              width: "100%",
              color: "white",
              backgroundColor: "rgba(0, 0, 0, 0.5)",
            }}
          >
            <h3>Banner Ad Here (Infolinks)</h3>
            <p style={{ fontSize: "0.8em" }}>
              {w}x{h}
            </p>
          </div>
        )}
      </div>
    </div>
  );
}

export default memo(InfolinksAd, propsEqual);
