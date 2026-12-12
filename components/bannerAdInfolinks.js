import { memo, useEffect, useRef, useState } from "react";
import { findAdType, propsEqual } from "./bannerAdPlaywire";
import { onInfolinksUnlocked } from "./utils/infolinks";
import sendEvent from "./utils/sendEvent";

// Same slots, sizes and mount/unmount lifecycle as PlaywireAd. Infolinks'
// loader runs once per window and has no API for slots added later, so each
// slot is its own same-origin iframe running the tag for that one slot:
// mounting loads a fresh ad, unmounting removes it. The frame's page is
// written into it here (no request of its own), so the ad starts loading the
// moment the slot mounts.
//
// Refresh matches Playwire's config (30s, only while the tab is visible) by
// loading a new iframe. Infolinks needs several seconds to fill one, so the
// ad on screen stays until the new one has filled, then gives way to it.
// Infolinks asks to be told about refresh before it runs live.
const REFRESH_MS = 30 * 1000;
const FILL_WAIT_MS = 15 * 1000;

// InArticle is the only product Infolinks serves for this account. It draws
// its ad at the IL_IN_ARTICLE marker, in "728x90" or "300x250". The CSS stops
// its one-second unfold, which is meant for ads between article paragraphs.
// infolinks_no_if lets the tag run inside a frame.
const slotPage = (w) => `<!doctype html><html><head><meta charset="utf-8"><style>
html,body{margin:0;padding:0;overflow:hidden;background:transparent}
[id^="IL_IN_ARTICLE"],[id^="IL_IN_ARTICLE"] *{transition:none!important;animation:none!important}
</style></head><body>
<div style="width:${w}px"><input type="hidden" name="IL_IN_ARTICLE" data-as="${w === 300 ? "300x250" : "728x90"}"></div>
<script>var infolinks_pid=3448812;var infolinks_wsid=0;var infolinks_no_if=0;</script>
<script src="https://resources.infolinks.com/js/infolinks_main.js"></script>
</body></html>`;

function writeSlot(frame, w) {
  if (!frame || frame.dataset.slot) return;
  frame.dataset.slot = "1";
  const doc = frame.contentDocument;
  doc.open();
  doc.write(slotPage(w));
  doc.close();
}

function isFilled(frame) {
  try {
    const area = frame.contentDocument.querySelector('[id^="IL_IN_ARTICLE_AD_AREA"]');
    if (!area || !area.offsetHeight || !area.childElementCount) return false;
    const img = area.querySelector("img");
    return !img || img.complete;
  } catch (e) {
    return false;
  }
}

// Infolinks serves this account InArticle only, on desktop in these sizes.
const isServed = ([w, h]) => (w === 728 && h === 90) || (w === 300 && h === 250);
// InArticle leaves the slot empty unless its frame is taller than the ad
// (20px is enough, measured). The box below clips the spare height.
const FRAME_SPARE = 40;

function InfolinksAd({ types, vertThresh = 0.3, screenW, screenH, showAdvertisementText = true }) {
  const [isClient, setIsClient] = useState(false); // false | true | "debug"
  const [unlocked, setUnlocked] = useState(false);
  const [load, setLoad] = useState(0); // newest frame
  const [shown, setShown] = useState(0); // frame the player sees
  const loadingFrame = useRef(null);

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
  }, [live, w, h]);

  useEffect(() => {
    if (!live) return;
    if (load === shown) {
      const id = setInterval(() => {
        if (document.visibilityState === "visible") setLoad(shown + 1);
      }, REFRESH_MS);
      return () => clearInterval(id);
    }
    const started = Date.now();
    const id = setInterval(() => {
      if (isFilled(loadingFrame.current)) setShown(load);
      // No fill: keep the ad on screen and try again at the next refresh.
      else if (Date.now() - started > FILL_WAIT_MS) setLoad(shown);
    }, 250);
    return () => clearInterval(id);
  }, [live, load, shown]);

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
        {live &&
          (load === shown ? [shown] : [load, shown]).map((n) => (
            <iframe
              key={`${w}x${h}-${n}`}
              ref={(frame) => {
                writeSlot(frame, w);
                if (n === load && frame) loadingFrame.current = frame;
              }}
              width={w}
              height={h + FRAME_SPARE}
              title="Advertisement"
              scrolling="no"
              style={{
                border: 0,
                position: "absolute",
                top: 0,
                left: 0,
                zIndex: n === shown ? 1 : 0,
                background: "transparent",
              }}
            />
          ))}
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
