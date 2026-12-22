import { useCallback, useEffect, useRef, useState } from 'react';
import Head from 'next/head';
import { useRouter } from 'next/router';
import styles from '@/styles/MapPage.module.css';
import { FaArrowLeft, FaArrowRight, FaHeart, FaMapMarkerAlt, FaPlay } from 'react-icons/fa';
import { useTranslation } from '@/components/useTranslations'
import config from '@/clientConfig';
import { getHeaders } from '@/components/auth/auth';
import { toast } from 'react-toastify';
import { asset, stripBase, localePath, localizedPath } from '@/lib/basePath';
import { GlowName, nameGlowProps, GLOW_DARK } from '@/components/utils/usernameWithFlag';
import { mapTitle, mapDescription, isIndexableMap, mapFallbackShort, mapQuiz } from '@/shared/mapSeo';
import { landingKey, landingPath } from '@/shared/modes/landings';
import { isCrazyGamesHost } from '@/components/utils/getPlatform';
import sendEvent from '@/components/utils/sendEvent';
import WavingFlag from '@/components/ui/WavingFlag';
import { MapLaunch } from '@/components/MapLaunch';
import Navbar from '@/components/ui/navbar';

// Portal builds live on other origins and must never point a canonical at www.
const isMainSite = process.env.NEXT_PUBLIC_COOLMATH !== 'true' && process.env.NEXT_PUBLIC_POKI !== 'true'
  && process.env.NEXT_PUBLIC_GAMEDISTRIBUTION !== 'true' && process.env.NEXT_PUBLIC_6X !== 'true'
  && process.env.NEXT_PUBLIC_SCHOOLGUESSR !== 'true';

function MapBanner({ data, active }) {
  const [locations] = useState(() => {
    const points = [...new Set(data.map(({ lat, lng }) => `${lat},${lng}`))];
    for (let i = points.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [points[i], points[j]] = [points[j], points[i]];
    }
    return points;
  });
  // Fade in the first panorama before starting the next download.
  const [current, setCurrent] = useState(-1);
  const [loaded, setLoaded] = useState(-1);
  useEffect(() => {
    // An incoming frame discarded offscreen has to load again before fading.
    if (!active && current >= 0) setLoaded(last => Math.min(last, current));
  }, [active, current]);

  // Keep the incoming iframe mounted when it becomes the visible one.
  // Google fires load before the panorama tiles finish painting.
  const frames = [Math.max(0, current)];
  if (current >= 0 && active && locations.length > 1) frames.push(current + 1);
  return frames.map(index => (
    <iframe
      key={index}
      className={index === current ? styles.iframe : `${styles.iframe} ${styles.incoming} ${loaded === index ? styles.ready : ''}`}
      loading="lazy"
      allowFullScreen
      referrerPolicy="no-referrer-when-downgrade"
      src={`//www.google.com/maps/embed/v1/streetview?key=AIzaSyA2fHNuyc768n9ZJLTrfbkWLNK3sLOK-iQ&location=${locations[index % locations.length]}&fov=60`}
      onLoad={() => setLoaded(last => Math.max(last, index))}
      onAnimationEnd={() => setCurrent(index)}
    />
  ));
}

export default function MapPage({ }) {
  const router = useRouter();
  const { t: text, lang } = useTranslation('common');
  const [mapData, setMapData] = useState({});
  const quiz = isMainSite && !isCrazyGamesHost() && mapQuiz(mapData);
  const [launchTarget, setLaunchTarget] = useState(null);
  const launching = !!launchTarget;
  const [bannerVisible, setBannerVisible] = useState(false);
  const foldRef = useRef(null);

  // The edge Worker (workers/seo-edge) appends a crawlable #map-seo block
  // to the served HTML with the same facts this page renders once its fetch
  // lands. One copy for a crawler, one for a person: drop the static one
  // the moment the app owns the page.
  useEffect(() => {
    document.getElementById('map-seo')?.remove();
  }, []);

  useEffect(() => {
    const {apiUrl} = config()
    const queryParams = new URLSearchParams(window.location.search);
    let slug = router.query.s || router.query.slug || queryParams.get('s') || queryParams.get('slug');

    console.log('also can be the format /map/slug');
    const fullPath = stripBase(window.location.pathname);
    if (fullPath.startsWith('/map/') && !slug) {
       slug = fullPath.split('/map/')[1];
    }
    // Legacy /map?s=<slug> links: swap the address bar to the clean URL so
    // shares and bookmarks carry it forward. Main site only: portal builds
    // load assets relative to the document and must keep their URL shape.
    if (isMainSite && slug && !fullPath.startsWith('/map/') && !window.location.search.includes('crazygames')
        && /^[a-z0-9_-]{1,80}$/i.test(slug)) {
      const as = `/map/${slug}`;
      try { window.history.replaceState({ ...window.history.state, as }, '', as); } catch {}
    }

    if (!slug) {
      // Deep-link page only — a slugless /map has nothing to show, so land
      // on the community maps browser instead of an empty husk.
      router.replace('/maps');
      return;
    }

    fetch(apiUrl+`/api/map/publicData?slug=${slug}`,{
      headers: getHeaders()
    }).then(async res => {
      if (res.ok) {
        const data = await res.json();
        console.log('fetched map data:', data);
        setMapData(data.mapData);
      } else {
        console.error('Failed to fetch map data:', res);
        if(res.status === 404) {
          router.push('/404');
        }
      }
    }).catch(err => {
      alert('An error occurred while fetching map data');
    });
  }, []);

  // Play must be on the first screen on every device. The banner is the part
  // that gives way: it gets whatever height the top bar and intro leave
  // (capped in CSS), and hides when that is too little to show anything.
  // Measured, not estimated, because a long map name wraps to several lines.
  useEffect(() => {
    const fold = foldRef.current;
    if (!fold || !mapData.name) return;
    const scroller = fold.parentElement;
    const banner = fold.querySelector(`.${styles.banner}`);
    const play = fold.querySelector(`.${styles.play}`);
    const others = [...fold.children].filter((el) => el !== banner);
    let fits = false;
    let inView = false;
    const sync = () => setBannerVisible(fits && inView && !document.hidden);
    const measure = () => {
      // Everything from the top of the page to the bottom of Play, except
      // the banner itself, plus a little air under the button.
      const used = play.getBoundingClientRect().bottom - fold.getBoundingClientRect().top - banner.offsetHeight + 16;
      const room = scroller.clientHeight - used;
      fits = room >= 120;
      fold.style.setProperty('--fold-room', `${fits ? room : 0}px`);
      sync();
    };
    const ro = new ResizeObserver(measure);
    ro.observe(scroller);
    others.forEach((el) => ro.observe(el));
    measure();
    // Don't spin up another Google renderer every five seconds while the
    // banner is collapsed, scrolled away or in a background tab.
    const observer = new IntersectionObserver(([entry]) => {
      inView = entry.intersectionRatio > 0;
      sync();
    }, { threshold: 0.001 });
    observer.observe(banner);
    document.addEventListener('visibilitychange', sync);
    return () => {
      ro.disconnect();
      observer.disconnect();
      document.removeEventListener('visibilitychange', sync);
    };
  }, [mapData.name]);

  useEffect(() => {
    if (isMainSite && !window.location.search.includes('crazygames')) {
      router.prefetch(localePath('/')).catch(() => {});
    }
  }, [router]);

  const handlePlayButtonClick = () => {
    const crazy = window.location.search.includes('crazygames');
    const target = `${localePath('/')}?map=${encodeURIComponent(mapData.countryCode || mapData.slug)}${crazy ? '&crazygames=true' : ''}`;
    if (!isMainSite || crazy) {
      window.location.href = target;
      return;
    }
    setLaunchTarget(target);
  };

  // A prefetched route can replace the page partway through the fade.
  const openGame = useCallback(async () => {
    try {
      if (!await router.push(launchTarget)) setLaunchTarget(null);
    } catch (error) {
      if (error.cancelled) setLaunchTarget(null);
      else window.location.href = launchTarget;
    }
  }, [launchTarget, router]);

  const backToGame = () => {
    window.location.href = `${localePath('/')}${window.location.search.includes('crazygames') ? '?crazygames=true' : ''}`;
  };

  // .maps-page is the accent scope (styles/globals.scss), so --primary and the
  // HUD-chip tones below follow an equipped background like the maps browser.
  return (
    <>
      <Head>
        {/* shared/mapSeo.js: the same functions the edge Worker uses for the
            raw HTML, so the crawler's tags and the hydrated tags agree. */}
        <title>{mapData?.name ? mapTitle(mapData.name) : `${text('communityMaps')} - WorldGuessr`}</title>
        <meta name="description" content={
          mapData?.name
            ? mapDescription(mapData.description_short || mapFallbackShort(mapData.name, mapData.locationsCnt, mapData.countryCode ? 'WorldGuessr' : mapData.created_by))
            : 'Explore the world on WorldGuessr, a free GeoGuessr alternative.'
        } />
        {isMainSite && mapData?.slug && (
          <link rel="canonical" href={`https://www.worldguessr.com/map/${mapData.slug}`} />
        )}
        {/* Thin maps (shared/mapSeo.js isIndexableMap) are not search results.
            The edge Worker sets this in the raw HTML; this is the rendered-DOM
            copy for crawlers that only read the page after hydration. */}
        {mapData?.name && !isIndexableMap(mapData) && <meta name="robots" content="noindex" />}
        <link rel="icon" type="image/x-icon" href={asset("/icon.ico")} />
        <meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no" />
      </Head>
      <style>{`.mainBody { user-select: auto !important; }`}</style>

      <div className={`maps-page ${styles.page}`} inert={launching}>
      <div className={styles.scroll}>
        {/* The first screen: top bar, banner and intro never exceed the
            viewport, so Play is always visible without scrolling. The banner
            is the part that gives way (see .fold). */}
        <div className={styles.fold} ref={foldRef}>
          <header className={styles.topbar}>
            <button className={styles.back} onClick={backToGame} aria-label={text('backToGame')} title={text('backToGame')}>
              <FaArrowLeft />
            </button>
            <button className={styles.wordmark} onClick={backToGame}>WorldGuessr</button>
          </header>

          {mapData.name && (
            <>
              {/* Full-bleed. Nothing is laid over the pano: Google's logo and
                  attribution along its bottom edge must stay legible. */}
              <div className={mapData.countryCode ? `${styles.banner} ${styles.bannerFlag}` : styles.banner}>
                {mapData.data?.length > 0 && <MapBanner key={mapData.slug} data={mapData.data} active={bannerVisible} />}
                {/* Country maps have no locations to show. A flag cropped to a
                    wide banner loses its stars, so the whole flag sits straight on
                    the page's dimmed photo (.bannerFlag). */}
                {mapData.countryCode && (
                  <>
                    {/* waves once on arrival and ripples under the mouse */}
                    <div className={styles.flag}>
                      {/* a small glow in the flag's colours, no wider than the
                          flag; it grows a little under the mouse */}
                      <span className={styles.flagLit}>
                        <img className={styles.flagHalo} src={`https://flagcdn.com/w320/${mapData.countryCode.toLowerCase()}.png`} alt="" decoding="async" />
                        <WavingFlag className={styles.flagImg} src={`https://flagcdn.com/w1280/${mapData.countryCode.toLowerCase()}.png`} wave={1} />
                      </span>
                    </div>
                  </>
                )}
              </div>

              <div className={styles.content}>
                {mapData.in_review && (
                  <p className={styles.notice}>This map is currently under review.</p>
                )}
                {mapData.reject_reason && (
                  <p className={`${styles.notice} ${styles.noticeRejected}`}>This map has been rejected: {mapData.reject_reason}</p>
                )}

                <section className={styles.intro}>
                  <div className={styles.introText}>
                    <h1 className={styles.title}>{mapData.name}</h1>
                    {mapData.description_short && <p className={styles.tagline}>{mapData.description_short}</p>}

                    {/* data-nosnippet: Google was quoting the stats in search
                        snippets as "📍11Locations ❤️0Hearts". Chrome, not prose. */}
                    <ul className={styles.chips} data-nosnippet="">
                      {mapData.data && typeof mapData.locationsCnt === 'number' && (
                        <li><FaMapMarkerAlt /> {mapData.locationsCnt.toLocaleString()} {text('locations').toLowerCase()}</li>
                      )}
                      {typeof mapData.plays === 'number' && (
                        <li><FaPlay /> {mapData.plays.toLocaleString()} {text('plays').toLowerCase()}</li>
                      )}
                      {typeof mapData.hearts === 'number' && (
                        <li><FaHeart /> {mapData.hearts.toLocaleString()}</li>
                      )}
                    </ul>
                  </div>

                  <div className={styles.cta}>
                    <button className={styles.play} onClick={handlePlayButtonClick} disabled={launching} aria-busy={launching}>
                      <FaPlay /> {text('playThisMap')}
                    </button>
                    <p className={styles.author}>
                      {/* ONE name on the page and nothing virtualised, so this one
                          keeps the motion it was sold, unlike the tiles in the grid.
                          .author never clips, so the boxless carrier is all this needs.

                          THE <strong> GOES INSIDE THE CARRIER, NOT AROUND IT. globals.scss
                          styles bare `span` with `font-weight: 500`, and that rule beats
                          an inherited bold, so a glow span wrapped around the <strong>
                          would UNBOLD this name the day its creator equipped something,
                          which is exactly the "buying a glow changed my layout" class of
                          bug. Nested this way the <strong> keeps its own weight and the
                          halo reaches it by inheritance, because text-shadow inherits. */}
                      Created by <GlowName glow={nameGlowProps(mapData.created_by_glow, GLOW_DARK)}>
                        <strong>{mapData.created_by}</strong>
                      </GlowName>
                      {mapData.created_at && ` · ${mapData.created_at} ${text('ago')}`}
                    </p>
                  </div>
                </section>
              </div>
            </>
          )}
        </div>

        {mapData.name && (
          <div className={`${styles.content} ${styles.rest}`}>
            {(mapData.description_long || mapData.recognitionTips || quiz) && (
              <section className={styles.about}>
                {mapData.description_long && (
                  <>
                    <h2 className="map-section-title">{text('aboutThisMap')}</h2>
                    {mapData.description_long.split('\n').filter((l) => l.trim()).map((line, index) => <p key={index}>{line}</p>)}
                  </>
                )}
                {quiz && (
                  <a className={styles.quizLink} href={asset(localizedPath(landingPath(quiz), lang))}
                    onClick={() => sendEvent('quiz_region_click', { quiz_source: 'map', quiz_mode: quiz.mode, quiz_region: quiz.region })}>
                    {text(landingKey(quiz, 'Heading'))} <FaArrowRight aria-hidden="true" />
                  </a>
                )}
                {/* Country maps: the recognition guide from officialCountryMaps.json.
                    The edge Worker prints the same paragraphs into the raw HTML. */}
                {mapData.recognitionTips && (
                  <>
                    <h2 className="map-section-title">How to recognize {mapData.name}</h2>
                    {mapData.recognitionTips.split('\n').filter(Boolean).map((line, index) => <p key={`tip-${index}`}>{line}</p>)}
                  </>
                )}
              </section>
            )}

            <a className={styles.browse} href={localePath('/maps')}>
              {text('communityMaps')} <FaArrowRight />
            </a>
          </div>
        )}
      </div>
      </div>
      {launching && (
        <>
          <MapLaunch label={`${text('loading')}...`} mapName={mapData.name} onCovered={openGame} />
          <Navbar shown loading screen="singleplayer" backBtnPressed={backToGame} onNavbarPress={backToGame}
            gameOptions={{ location: mapData.countryCode || mapData.slug, countryMap: !!mapData.countryCode, communityMapName: mapData.name }} />
        </>
      )}
    </>
  );
}
