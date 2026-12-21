import Head from "next/head";
import { useEffect } from "react";
import { useRouter } from "next/router";
import { asset, stripBase, LOCALES, localizedPath, withoutLocale } from '@/lib/basePath';
import { getLangFromPath } from '@/components/useTranslations';
import { installCloseAdGuard } from '@/components/utils/closeAdGuard';
import { loadAdStack, preloadAdStack } from '@/components/utils/adArm';
import { loadPlaygamaBridge } from '@/components/utils/playgamaBridge';
import { APP_STORE_URL, DISCORD_URL, GITHUB_URL, PLAY_STORE_RATING, PLAY_STORE_URL, YOUTUBE_URL } from '@/lib/aboutContent';

// www is the canonical WorldGuessr host — every absolute social/search URL
// must stay on it so previews and canonicals agree.
const SITE_URL = "https://www.worldguessr.com";
const SCHOOL_URL = "https://schoolguessr.com";

// Social/search preview art, keyed by brand. og:image needs ABSOLUTE URLs
// (crawlers ignore relative ones), so never run these through asset().
// width/height are the files' true pixel sizes — keep in sync if art changes.
const BRANDS = {
  worldguessr: {
    siteName: "WorldGuessr",
    siteUrl: SITE_URL,
    twitterCard: "summary_large_image",
    ogImage: { url: `${SITE_URL}/worldguessr-1200x630.png`, width: 1200, height: 630, type: "image/png" },
    // Both ratios so Google can pick the square for square search thumbnails.
    searchImages: [
      `${SITE_URL}/worldguessr-1200x630.png`,
      `${SITE_URL}/worldguessr_square_1200.png`,
    ],
  },
  schoolguessr: {
    // Still the 500x500 logo — needs dedicated 1200x630 + 1200x1200 art.
    // Once made, swap these entries and flip twitterCard to
    // "summary_large_image" ("summary" renders a square logo better).
    siteName: "SchoolGuessr",
    siteUrl: SCHOOL_URL,
    twitterCard: "summary",
    ogImage: { url: `${SCHOOL_URL}/schoolguessrlogo.png`, width: 500, height: 500, type: "image/png" },
    searchImages: [`${SCHOOL_URL}/schoolguessrlogo.png`],
  },
};

export default function HeadContent({ text, inCoolMathGames, inCrazyGames = false, inGameDistribution = false, titleOverride, descOverride, imageOverride, canonicalOverride, alternatePath, aboutContent }) {
  useEffect(() => {
    // Bridge owns platform detection in the 6x build, including CrazyGames
    // launches. Load it before any legacy portal URL/SDK checks.
    if (process.env.NEXT_PUBLIC_6X === "true") {
      loadPlaygamaBridge();
      // The SDK owns global state and remains initialized across remounts.
      return () => {};
    }

    // NEXT_PUBLIC_SCHOOLGUESSR: schoolguessr.com is not (yet) on the Playwire
    // property's domain allowlist — serving RAMP from an unapproved domain
    // risks flagging the whole account. Gate pending CK's allowlist approval;
    // remove the term once confirmed.
    if (!window.location.search.includes("crazygames") && !process.env.NEXT_PUBLIC_POKI &&
  !process.env.NEXT_PUBLIC_COOLMATH && !process.env.NEXT_PUBLIC_GAMEDISTRIBUTION &&
  !process.env.NEXT_PUBLIC_SCHOOLGUESSR && process.env.NEXT_PUBLIC_6X !== "true") {


  // start adinplay script
    // const scriptAp = document.createElement('script');
    // scriptAp.src = "https://api.adinplay.com/libs/aiptag/pub/SWT/worldguessr.com/tag.min.js";
    // scriptAp.async = true;
    // document.body.appendChild(scriptAp);
    // end adinplay script

// ── Playwire RAMP (NitroPay's replacement, Aug 2) ──────────────────────────
// RAMP boots in passive mode (see utils/playwire.js): no auto units, no video
// player — slots are declared explicitly by bannerAdPlaywire.js only.

      // Desktop waits for interaction even when a tutorial slot is ready.
      // Schedule startup outside the input handler to protect responsiveness.
      const INTERACTION_EVENTS = ['pointerdown', 'mousemove', 'touchstart', 'keydown', 'wheel'];
      const listenerOpts = { passive: true, capture: true };
      const onFirstInteraction = () => {
        removeInteractionListeners();
        if ('requestIdleCallback' in window) {
          requestIdleCallback(loadAdStack, { timeout: 1500 });
        } else {
          setTimeout(loadAdStack, 200);
        }
      };
      const removeInteractionListeners = () => {
        for (const evt of INTERACTION_EVENTS) {
          window.removeEventListener(evt, onFirstInteraction, listenerOpts);
        }
      };
      for (const evt of INTERACTION_EVENTS) {
        window.addEventListener(evt, onFirstInteraction, listenerOpts);
      }

      // Warm the script bytes once the page has fully settled — a preload
      // hint is network-only, so this keeps first-ad latency down without
      // giving up the interaction gate (execution still waits for a user).
      const schedulePreload = () => {
        if ('requestIdleCallback' in window) {
          requestIdleCallback(preloadAdStack, { timeout: 4000 });
        } else {
          setTimeout(preloadAdStack, 3000);
        }
      };
      if (document.readyState === 'complete') schedulePreload();
      else window.addEventListener('load', schedulePreload, { once: true });

      // Touch devices have no mousemove, so their first "interaction" is
      // usually the tap that LEAVES the home screen — meaning phones never
      // see the home ad at all under the pure gate. Touch-primary devices
      // therefore also load on a settle timer: 2s after the load event
      // (past the initial-load burst, within typical menu dwell), via idle
      // callback, executing from the preloaded cache. Desktop keeps the
      // pure gate — mousemove fires it effectively instantly anyway.
      // loadAdStack is idempotent, so gate + timer can't double-load.
      // (2s, down from 3.5s, Aug 3: revenue concession — the only inventory
      // still sacrificed is sub-2s bounces, which never monetize anyway.)
      let touchFallbackTimer = null;
      const scheduleTouchFallback = () => {
        touchFallbackTimer = setTimeout(() => {
          if ('requestIdleCallback' in window) {
            requestIdleCallback(loadAdStack, { timeout: 2000 });
          } else {
            loadAdStack();
          }
        }, 2000);
      };
      const isTouchPrimary = window.matchMedia?.('(pointer: coarse)')?.matches;
      if (isTouchPrimary) {
        if (document.readyState === 'complete') scheduleTouchFallback();
        else window.addEventListener('load', scheduleTouchFallback, { once: true });
      }

      const stopCloseAdGuard = installCloseAdGuard();
      return () => {
        stopCloseAdGuard();
        removeInteractionListeners();
        window.removeEventListener('load', schedulePreload);
        window.removeEventListener('load', scheduleTouchFallback);
        if (touchFallbackTimer) clearTimeout(touchFallbackTimer);
      };
    } else if(window.location.search.includes("crazygames")) {
      console.log("CrazyGames detected");
    //<script src="https://sdk.crazygames.com/crazygames-sdk-v3.js"></script>
    const script = document.createElement('script');
    script.src = "https://sdk.crazygames.com/crazygames-sdk-v3.js";
    script.async = false;
    console.log(window.CrazyGames)
    // on script load
    script.onload=() => {
      console.log("sdk loaded", window.CrazyGames)
      if(window.onCrazyload) {
        window.onCrazyload();
      }
    }
    document.body.appendChild(script);
    return () => {
      document.body.removeChild(script);
    }
    } else if(process.env.NEXT_PUBLIC_COOLMATH === "true") {
      /*<script
src="https://ajax.googleapis.com/ajax/libs/jquery/3.6.3/jquery.min.js"></script>
<script type="text/ja
vascript"
src="https://www.coolmathgames.com/sites/default/files/cmg
-
ads.js"></script>*/

      const script = document.createElement('script');
      script.src = "https://ajax.googleapis.com/ajax/libs/jquery/3.6.3/jquery.min.js";
      script.async = false;
      document.body.appendChild(script);

      const script2 = document.createElement('script');
      script2.src = "https://www.coolmathgames.com/sites/default/files/cmg-ads.js";
      script2.async = false;
      document.body.appendChild(script2);

      // NitroPay removed (Playwire swap, Aug 2). The CMG build's optional
      // Nitro layer (behind the remote cmgopt.txt flag) is gone — decide with
      // CMG whether their build gets Playwire units at all.

      return () => {
        document.body.removeChild(script);
        document.body.removeChild(script2);
      }

      // DuckMath is a Poki build with the ad SDK suppressed: it sets both
      // NEXT_PUBLIC_POKI (to inherit Poki's accountless / relative-asset /
      // no-Playwire behavior) and NEXT_PUBLIC_DUCKMATH (whose only job is to
      // skip this loader). No poki-sdk.js means window.PokiSDK/window.poki are
      // never set, so every downstream Poki ad/gameplay hook self-disables.
    }else if(process.env.NEXT_PUBLIC_POKI === "true" && process.env.NEXT_PUBLIC_DUCKMATH !== "true") {
      //
      const script = document.createElement('script');
      script.src = "https://game-cdn.poki.com/scripts/v2/poki-sdk.js";
      script.async = true;
      // Init as soon as the SDK arrives, however slow the network is. A fixed
      // delay skipped init entirely when the script took longer to load.
      script.onload = () => {
        if (!window.PokiSDK || window.__pokiInitStarted) return;
        window.__pokiInitStarted = true;
        window.PokiSDK.init().then(() => {
          window.poki = true;
          window.PokiSDK.gameLoadingFinished();
        }).catch(() => {
          // Poki init failed (e.g. ad blocker) — load the game anyway.
        });
      };
      document.body.appendChild(script);



      return () => {
        document.body.removeChild(script);
      }

    } else if(process.env.NEXT_PUBLIC_GAMEDISTRIBUTION === "true") {
      window["GD_OPTIONS"] = {
        "gameId": "fef00656129743768437b7589b7c48b1",
        "onEvent": function(event) {
          switch (event.name) {
            case "SDK_READY":
              console.log("[GD] SDK Ready");
              break;
            case "SDK_GAME_START":
            case "SDK_ERROR":
            case "AD_ERROR":
            case "AD_SDK_CANCELED":
              // advertisement done or failed, resume game
              if(window.onGDResumeGame) window.onGDResumeGame();
              break;
            case "SDK_GAME_PAUSE":
              // pause game logic / mute audio
              if(window.onGDPauseGame) window.onGDPauseGame();
              break;
            case "SDK_REWARDED_WATCH_COMPLETE":
              if(window.onGDRewardedComplete) window.onGDRewardedComplete();
              break;
            case "SDK_REWARDED_WATCH_SKIPPED":
              console.log("[GD] Rewarded ad skipped");
              if(window.onGDRewardedSkipped) window.onGDRewardedSkipped();
              break;
          }
        },
      };
      (function(d, s, id) {
        var js, fjs = d.getElementsByTagName(s)[0];
        if (d.getElementById(id)) return;
        js = d.createElement(s);
        js.id = id;
        js.src = 'https://html5.api.gamedistribution.com/main.min.js';
        fjs.parentNode.insertBefore(js, fjs);
      }(document, 'script', 'gamedistribution-jssdk'));

      return () => {};
    }
  }, []);

  const router = useRouter();
  const isSchoolGuessr = process.env.NEXT_PUBLIC_SCHOOLGUESSR === "true";
  // Language homepages (/, /es, /fr, /de, /ru) are near-duplicate exports.
  // Without hreflang + self-canonicals Google clusters them and can pick a
  // non-English one to show every searcher (it served /es with a Spanish
  // title to English users). Main worldguessr.com only — platform builds
  // (Poki/CoolMath/CrazyGames/GD/SchoolGuessr/6x) live on other origins.
  const isMainSite = !isSchoolGuessr && !inCoolMathGames && !inCrazyGames && !inGameDistribution &&
    process.env.NEXT_PUBLIC_POKI !== "true" && process.env.NEXT_PUBLIC_COOLMATH !== "true" &&
    process.env.NEXT_PUBLIC_6X !== "true";
  const brand = isSchoolGuessr ? BRANDS.schoolguessr : BRANDS.worldguessr;
  const hasPageImage = isMainSite && !canonicalOverride && !!imageOverride;
  const ogImage = hasPageImage
    ? { url: SITE_URL + imageOverride.path, alt: imageOverride.alt, width: 1280, height: 720, type: "image/jpeg" }
    : brand.ogImage;
  const pathLang = getLangFromPath(stripBase(router.asPath));
  const homeCanonical = SITE_URL + localizedPath('/', pathLang);
  const localizedCanonical = alternatePath ? SITE_URL + alternatePath : homeCanonical;
  const englishPath = withoutLocale(alternatePath || '/');
  const schoolGuessrTitle = "SchoolGuessr - A kid-friendly GeoGuessr game!";
  const schoolGuessrDesc = "Play SchoolGuessr, a free, kid-friendly geography guessing game made for classrooms. Safe for schools, no chat, no user content.";
  const resolvedTitle = titleOverride || (isSchoolGuessr
    ? schoolGuessrTitle
    : inCoolMathGames
      ? "WorldGuessr - Play it now at CoolmathGames.com"
      : text("tabTitle"));
  const resolvedDesc = descOverride || (isSchoolGuessr ? schoolGuessrDesc : text("shortDescMeta"));
  const resolvedOgTitle = titleOverride || (isSchoolGuessr ? schoolGuessrTitle : text("fullTitle"));
  const resolvedOgDesc = descOverride || (isSchoolGuessr ? schoolGuessrDesc : text("fullDescMeta"));

  return (
          <Head>
      <title>{resolvedTitle}</title>
    <meta property="og:title" content={resolvedOgTitle}/>

    <meta name="description"
    content={resolvedDesc}
    />
    <meta property="og:description"
    content={resolvedOgDesc}
    />
    {canonicalOverride && <link rel="canonical" href={canonicalOverride} />}
    {isMainSite && !canonicalOverride && (
      <>
        <link rel="canonical" href={localizedCanonical} />
        <link rel="alternate" hrefLang="x-default" href={SITE_URL + englishPath} />
      </>
    )}
    {isMainSite && !canonicalOverride && LOCALES.map((lang) => (
      <link key={lang} rel="alternate" hrefLang={lang} href={SITE_URL + localizedPath(englishPath, lang)} />
    ))}

{/* No height=device-height here. On iOS Safari it pins the layout height to the
    full screen, taller than the toolbar-visible area, so the document becomes
    scrollable by the difference. A fast switch from a scrolled tab then leaves the
    page panned down: top cut off, black bar at the bottom, until reload.
    The html/body touch-action rule guards against accidental page pinches. */}
<meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover"/>
    <link rel="icon" type={isSchoolGuessr ? "image/png" : "image/x-icon"} href={asset(isSchoolGuessr ? "/schoolguessrlogo.png" : "/icon.ico")} />
<meta name="google-site-verification" content="7s9wNJJCXTQqp6yr1GiQxREhloXKjtlbOIPTHZhtY04" />
<meta name="yandex-verification" content="2eb7e8ef6fb55e24" />


{/* Preload CrazyGames SDK when on CrazyGames platform */}
{inCrazyGames && (
  <link rel="preload" href="https://sdk.crazygames.com/crazygames-sdk-v3.js" as="script" />
)}

{/* <script disable-devtool-auto src='https://cdn.jsdelivr.net/npm/disable-devtool'></script> */}


{/* data-adbreak-test="on" */}
{/*  */}


    <meta property="og:site_name" content={brand.siteName} />
    <meta property="og:image" content={ogImage.url} />
    <meta property="og:image:width" content={String(ogImage.width)} />
    <meta property="og:image:height" content={String(ogImage.height)} />
    <meta property="og:image:type" content={ogImage.type} />
    {hasPageImage && <meta property="og:image:alt" content={ogImage.alt} />}
    <meta property="og:url" content={isSchoolGuessr ? brand.siteUrl : canonicalOverride || (isMainSite ? localizedCanonical : SITE_URL)} />
    <meta property="og:type" content="website" />
    <meta name="twitter:card" content={brand.twitterCard} />
    <meta name="twitter:title" content={resolvedOgTitle} />
    <meta name="twitter:description" content={resolvedOgDesc} />
    <meta name="twitter:image" content={ogImage.url} />
    {hasPageImage && <meta name="twitter:image:alt" content={ogImage.alt} />}
    {hasPageImage && <meta name="robots" content="max-image-preview:large" />}
    {(isMainSite || isSchoolGuessr) && (
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: JSON.stringify(hasPageImage ? {
            "@context": "https://schema.org",
            "@type": "WebPage",
            name: resolvedTitle,
            url: localizedCanonical,
            inLanguage: pathLang,
            primaryImageOfPage: {
              "@type": "ImageObject",
              url: ogImage.url,
              width: ogImage.width,
              height: ogImage.height,
              caption: ogImage.alt,
            },
          } : {
            "@context": "https://schema.org",
            "@type": "WebSite",
            name: brand.siteName,
            url: brand.siteUrl,
            image: brand.searchImages,
          }).replace(/</g, "\\u003c"),
        }}
      />
    )}
    {/* Pages that carry the About panel (components/aboutPanel.js): the FAQ
        the panel shows, and on the homepage the game as a free software
        product. Both read from the same lib/aboutContent.js definition as
        the panel, so the markup and the visible text never drift: a rating
        or a question in here that is not on the page is a policy violation,
        not an optimization. */}
    {isMainSite && aboutContent && (
      <>
        {aboutContent.gameSchema && <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{
            __html: JSON.stringify({
              "@context": "https://schema.org",
              "@type": ["VideoGame", "SoftwareApplication"],
              name: brand.siteName,
              url: homeCanonical,
              description: text("shortDescMeta"),
              image: brand.searchImages,
              inLanguage: pathLang || "en",
              applicationCategory: "GameApplication",
              operatingSystem: "Web, Android, iOS",
              genre: "Geography",
              playMode: ["SinglePlayer", "MultiPlayer"],
              isAccessibleForFree: true,
              offers: { "@type": "Offer", price: "0", priceCurrency: "USD" },
              aggregateRating: {
                "@type": "AggregateRating",
                ratingValue: PLAY_STORE_RATING.value,
                ratingCount: PLAY_STORE_RATING.count,
                bestRating: "5",
                worstRating: "1",
              },
              publisher: { "@type": "Organization", name: brand.siteName, url: brand.siteUrl },
              sameAs: [GITHUB_URL, PLAY_STORE_URL, APP_STORE_URL, DISCORD_URL, YOUTUBE_URL],
            }),
          }}
        />}
        {/* Only where the panel shows questions: a FAQPage with none is
            invalid markup (a quiz landing page has no FAQ). */}
        {aboutContent.faq?.length > 0 && <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{
            __html: JSON.stringify({
              "@context": "https://schema.org",
              "@type": "FAQPage",
              mainEntity: aboutContent.faq.map(({ q, a }) => ({
                "@type": "Question",
                name: text(q),
                acceptedAnswer: { "@type": "Answer", text: text(a) },
              })),
            }),
          }}
        />}
      </>
    )}
</Head>
  )
}
