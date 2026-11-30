import React, { useEffect, useRef } from "react";

const StreetView = ({
  nm = false,
  npz = false,
  showRoadLabels = true,
  lat,
  long,
  panoId,
  heading,
  pitch,
  showAnswer = false,
  hidden = false,
  // PURE-IDLE state (home menu, staging lobby, join screen, queue, 2v2 end):
  // the frame gets display:none, which is the ONLY thing that makes Chrome
  // stop servicing a cross-origin iframe's rAF — opacity:0 keeps the Google
  // embed rendering at full rate. Never set for loading/conceal windows
  // (those fade back in; display kills the transition) — home.js pairs every
  // idle exit with a 2-frame `hidden` grace for exactly that reason.
  idle = false,
  slowEnter = false,
  // Blink round: blur the frame between the countdown and the guess (eased,
  // with a slight zoom that also hides the blur's soft edges). Input is off
  // while blurred so a blind pan cannot move the pano.
  blink = false,
  blurred = false,
  refreshKey = 0,
  onLoad
}) => {
  const iframeRef = useRef(null);
  const prevLocationRef = useRef(null);
  const prevRefreshKeyRef = useRef(refreshKey);
  const prevRoadLabelsRef = useRef(showRoadLabels);

  const buildSrc = () => {
    const headingParam = (heading !== null && heading !== undefined) ? `&heading=${heading}` : '';
    const pitchParam = (false && pitch !== null && pitch !== undefined) ? `&pitch=${pitch}` : '';
    // The Embed API can't hide road labels; the WorldGuessr Addons browser
    // extension (extension/) reads this hash inside the Google frame and does it there.
    // Always a hash, never none: dropping the fragment reloads the frame, while
    // swapping its value lets the extension flip labels on the live panorama.
    const roadLabelsHash = `#wg-road-labels=${showRoadLabels ? 'shown' : 'hidden'}`;
    return `https://www.google.com/maps/embed/v1/streetview?location=${lat},${long}&key=AIzaSyA_t5gb2Mn37dZjhsaJ4F-OPp1PWDxqZyI&fov=100&language=en${headingParam}${pitchParam}${roadLabelsHash}`;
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
        iframeRef.current.src = buildSrc();
      }
      prevLocationRef.current = locationKey;
      prevRefreshKeyRef.current = refreshKey;
      prevRoadLabelsRef.current = showRoadLabels;
    }
  }, [lat, long, panoId, heading, pitch, refreshKey, showRoadLabels]);

  // Reload location logic. NEVER self-assign an empty src: iframe.src reads
  // back "" when unset, and assigning "" resolves against the page's base
  // URL — the pano frame would load worldguessr inside itself, whose copy
  // opens a second WS on the same account and gets the real tab uac-kicked.
  const reloadLocation = () => {
    const iframe = document.getElementById("streetview");
    if (!iframe) return;
    const cur = iframe.getAttribute('src');
    if (cur) {
      iframe.src = cur;
    } else if ((lat && long) || panoId) {
      // Recover a src-less frame instead of reloading "nothing".
      iframe.src = buildSrc();
    }
  };
  if(typeof window !== 'undefined')  window.reloadLoc = reloadLocation;

  if((!lat || !long) && !panoId) {
    return null;
  }

  // panoId path intentionally disabled — game resolves panoramas by lat/lng.
  return (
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
        height: "calc(100vh + 300px)",
        zIndex: 100,
        transform: blink && blurred ? "translateY(-285px) scale(1.08)" : "translateY(-285px)",
        filter: blink ? (blurred ? "blur(28px) brightness(0.6)" : "none") : undefined,
        // Reveal snaps open, re-blur eases (see customStreetView.js); keeps
        // #streetview's opacity fade, which an inline transition replaces.
        transition: blink ? (blurred ? "opacity 0.2s ease-out, filter 220ms ease-out, transform 220ms ease-out" : "opacity 0.2s ease-out") : undefined,
        pointerEvents: blink && blurred ? "none" : undefined,
        border: "none",
        backgroundColor: "#1a1a2e", // Dark background to prevent white flash during loading
      }}
      id="streetview"
    />
  );
};

export default StreetView;