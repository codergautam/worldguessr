import React, { useEffect, useRef } from "react";
import { blinkEase, BLINK_BLUR_MS, BLINK_SHORT_BLUR_MS, BLINK_UNBLUR_MS, BLINK_SHORT_UNBLUR_MS, BLINK_COVER_MS } from "@/shared/game/blink";

const StreetView = ({
  nm = false,
  npz = false,
  showRoadLabels = true,
  lat,
  long,
  panoId,
  heading,
  pitch,
  // Location pitch is off (below); a hand-placed round opts in with this.
  forcedPitch,
  showAnswer = false,
  hidden = false,
  // PURE-IDLE state (home menu, staging lobby, join screen, queue, 2v2 end):
  // the frame gets display:none, which is the ONLY thing that makes Chrome
  // stop servicing a cross-origin iframe's rAF — opacity:0 keeps the Google
  // embed rendering at full rate. Wait for a preload to finish and fade out
  // before parking it. home.js holds `hidden` for two frames on idle exit.
  idle = false,
  slowEnter = false,
  // Blink keeps the embed at its native size and fades a separate cover.
  blink = false,
  blinkShortEase = false,
  blurred = false,
  // Blink guess phase: the veil turns opaque after the blur, then
  // onBlinkCovered lets home.js park the embed under it until the guess.
  blinkGuessing = false,
  onBlinkCovered,
  refreshKey = 0,
  onLoad
}) => {
  const iframeRef = useRef(null);
  const prevLocationRef = useRef(null);
  const prevRefreshKeyRef = useRef(refreshKey);
  const prevRoadLabelsRef = useRef(showRoadLabels);
  // Flipped to force a real reload of an unchanged location (see buildSrc).
  const reloadFlipRef = useRef(false);

  const buildSrc = () => {
    const headingParam = (heading !== null && heading !== undefined) ? `&heading=${heading}` : '';
    const pitchParam = (forcedPitch !== null && forcedPitch !== undefined) ? `&pitch=${forcedPitch}`
      : (false && pitch !== null && pitch !== undefined) ? `&pitch=${pitch}` : '';
    // The Embed API can't hide road labels; the WorldGuessr Addons browser
    // extension (extension/) reads this hash inside the Google frame and does it there.
    // Always a hash, never none: dropping the fragment reloads the frame, while
    // swapping its value lets the extension flip labels on the live panorama.
    const roadLabelsHash = `#wg-road-labels=${showRoadLabels ? 'shown' : 'hidden'}`;
    // With a fragment on the URL, assigning the same src again is a fragment
    // navigation and reloads nothing. A reload swaps the order of two
    // parameters instead: a different URL to the browser, the same request to
    // Google (the Embed API rejects parameters it does not know).
    const fixed = reloadFlipRef.current ? '&language=en&fov=100' : '&fov=100&language=en';
    return `https://www.google.com/maps/embed/v1/streetview?location=${lat},${long}&key=AIzaSyA_t5gb2Mn37dZjhsaJ4F-OPp1PWDxqZyI${fixed}${headingParam}${pitchParam}${roadLabelsHash}`;
  };
  // The src for a real reload: never the frame's current URL.
  const reloadSrc = () => {
    const cur = (iframeRef.current?.getAttribute('src') || '').split('#')[0];
    if (buildSrc().split('#')[0] === cur) reloadFlipRef.current = !reloadFlipRef.current;
    return buildSrc();
  };

  // Update iframe src when location or refreshKey changes
  // DON'T reset hasLoaded - keep showing old content until new loads
  useEffect(() => {
    if (iframeRef.current && (lat && long || panoId)) {
      const locationKey = `${lat}-${long}-${panoId}`;
      const locationChanged = prevLocationRef.current !== null && prevLocationRef.current !== locationKey;
      const refreshKeyChanged = prevRefreshKeyRef.current !== refreshKey;
      const roadLabelsChanged = prevRoadLabelsRef.current !== showRoadLabels;
      // A src-less element means the iframe was recreated while the location
      // refs survived (lat/long blipped null — the null render below tears
      // the DOM down but not this component instance — then the SAME
      // location came back, so the key comparison alone would skip). An
      // unset src is never valid: it reads back as "" and any reassignment
      // navigates the frame to the site itself (same-origin self-embed →
      // duplicate WS → 'uac' kick).
      const srcMissing = !iframeRef.current.getAttribute('src');

      // Update if location changed, refreshKey changed, road labels toggled, or first time
      if (locationChanged || refreshKeyChanged || roadLabelsChanged || !prevLocationRef.current || srcMissing) {
        window.googleMapsIframeStartTime = performance.now();
        // A label toggle alone only swaps the hash (the extension flips the
        // labels on the live panorama); everything else must load.
        const labelsOnly = roadLabelsChanged && !locationChanged && !refreshKeyChanged && prevLocationRef.current && !srcMissing;
        iframeRef.current.src = labelsOnly ? buildSrc() : reloadSrc();
      }
      prevLocationRef.current = locationKey;
      prevRefreshKeyRef.current = refreshKey;
      prevRoadLabelsRef.current = showRoadLabels;
    }
  }, [lat, long, panoId, heading, pitch, forcedPitch, refreshKey, showRoadLabels]);

  // Reload location logic. NEVER self-assign an empty src: iframe.src reads
  // back "" when unset, and assigning "" resolves against the page's base
  // URL — the pano frame would load worldguessr inside itself, whose copy
  // opens a second WS on the same account and gets the real tab uac-kicked.
  useEffect(() => {
    const reloadLocation = () => {
      const iframe = iframeRef.current;
      if (iframe && ((lat && long) || panoId)) iframe.src = reloadSrc();
    };
    window.reloadLoc = reloadLocation;
    return () => { if (window.reloadLoc === reloadLocation) window.reloadLoc = null; };
  }, [lat, long, panoId, heading, forcedPitch, showRoadLabels]);

  if((!lat || !long) && !panoId) {
    return null;
  }

  // panoId path intentionally disabled — game resolves panoramas by lat/lng.
  const ease = blink && blinkEase(blurred, blinkShortEase);
  return (
    <>
    <iframe
      ref={iframeRef}
      className={`${(npz && nm && !showAnswer) ? 'nmpz' : ''} ${hidden ? "hidden" : ""} ${idle ? "sv-idle" : ""} ${slowEnter ? "streetview--duel-enter" : ""} streetview`}
      referrerPolicy="no-referrer-when-downgrade"
      allow="accelerometer; autoplay; clipboard-write; encrypted-media; picture-in-picture"
      onLoad={() => {
        if (window.googleMapsIframeStartTime) {
          console.log(`[PERF] StreetView: Google Maps iframe loaded in ${(performance.now() - window.googleMapsIframeStartTime).toFixed(2)}ms`);
        }
        if (onLoad && (lat && long || panoId)) {
          onLoad();
        }
      }}
      loading="eager"
      style={{
        width: "100vw",
        // 80px off the top buries Google's address card (66px tall), 15px off
        // the bottom its controls. Keep the overhang small: the viewer draws
        // and fetches tiles for the hidden strip too.
        height: "calc(100vh + 95px)",
        zIndex: 100,
        transform: "translateY(-80px)",
        pointerEvents: blink && blurred ? "none" : undefined,
        border: "none",
        backgroundColor: "#1a1a2e", // Dark background to prevent white flash during loading
      }}
      id="streetview"
      aria-label="Street View"
    />
    {blink && (
      <div
        aria-hidden="true"
        className="blink-veil"
        onTransitionEnd={(e) => {
          if (blinkGuessing && e.target === e.currentTarget && e.propertyName === "background-color") onBlinkCovered?.();
        }}
        style={{
          opacity: blurred ? 1 : 0,
          visibility: blurred && !hidden ? "visible" : "hidden",
          // Guessing: fade to the opaque cover once the blur has settled. On
          // the way out the cover stays opaque until the veil has faded.
          backgroundColor: blinkGuessing ? "#1a1a2e" : undefined,
          transition: `opacity ${ease}, visibility ${hidden ? "0.2s" : ease}, background-color `
            + (blinkGuessing
              ? `${BLINK_COVER_MS}ms ease-in ${blinkShortEase ? BLINK_SHORT_BLUR_MS : BLINK_BLUR_MS}ms`
              : `0s linear ${blinkShortEase ? BLINK_SHORT_UNBLUR_MS : BLINK_UNBLUR_MS}ms`),
        }}
      />
    )}
    </>
  );
};

export default StreetView;
