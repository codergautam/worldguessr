import React, { useState, useEffect, useCallback, useRef } from "react";
import { toast } from "react-toastify";
import { FaSearch, FaPlus, FaArrowLeft, FaMapMarkedAlt, FaChevronDown, FaChevronUp } from "react-icons/fa";
import MakeMapForm from "./makeMap";
import MapTile from "./mapTile";
import config from "@/clientConfig";
import gameStorage from "@/components/utils/localStorage";
import { useMapSearch } from "../hooks/useMapSearch";
import { asset } from '@/lib/basePath';
import nameFromCode from "../utils/nameFromCode";
import { useTranslation } from '@/components/useTranslations';
import { timerStops, timerForMode, nearestTimerStopIndex, isBlinkTimer } from '@/shared/game/blink';
import { CHINA_SLUG } from '@/components/china/chinaMode';

export default function MapView({
    gameOptions,
    setGameOptions,
    showOptions,
    showTimerOption,
    // Blink stops (0.1-5s) only where blink rounds run (singleplayer: classic
    // and country/continent guesser).
    allowBlink = false,
    close,
    closeLabel,
    session,
    text,
    onMapClick,
    chosenMap,
    showAllCountriesOption,
    hideCountryGuessrModes,
    makeMap,
    setMakeMap,
    initMakeMap,
    searchTerm,
    setSearchTerm,
    searchResults,
    setSearchResults
}) {
    const { lang } = useTranslation();
    // Set by the WorldGuessr Addons extension's page script (extension/).
    const addonsInstalled = typeof document !== 'undefined' && document.documentElement.dataset.wgAddons === '1';
    const [mapHome, setMapHome] = useState({
        message: text("loading") + "...",
    });
    const [heartingMap, setHeartingMap] = useState("");
    const [isLoading, setIsLoading] = useState(true);
    const [searchLoading, setSearchLoading] = useState(false);
    const [expandedSections, setExpandedSections] = useState({});
    // Cache the container's content-box width so getMapsPerRow doesn't have
    // to query the DOM (and re-layout) on every render.
    const containerRef = useRef(null);
    const [containerWidth, setContainerWidth] = useState(0);

    const { handleSearch } = useMapSearch(session, setSearchResults, setSearchLoading);

    useEffect(() => {
        handleSearch(searchTerm);
    }, [searchTerm, handleSearch]);

    // useCallback: this is a prop of every MapTile — a fresh identity here
    // re-renders the entire grid through the tiles' memo.
    const refreshHome = useCallback(function refreshHome(removeMapId) {
        if (removeMapId) {
            setMapHome((prev) => {
                const newMapHome = { ...prev };
                Object.keys(newMapHome).forEach((section) => {
                    newMapHome[section] = newMapHome[section].filter((m) => m.id !== removeMapId.removeMap);
                });
                return newMapHome;
            });
            return;
        }

        setIsLoading(true);
        window.cConfig = config();

        // Lazy-load the ~70KB backupMapHome JSON only when the API is slow or
        // unreachable, so it stays out of the home-page bundle.
        const loadBackupFallback = () => {
            import("../utils/backupMapHome.js").then(({ backupMapHome }) => {
                setMapHome(backupMapHome);
                setIsLoading(false);
            });
        };

        let backupMapHomeTimeout = setTimeout(loadBackupFallback, 5000);

        const isAnon = !session?.token?.secret;
        const mapHomeUrl = window.cConfig.apiUrl + "/api/map/mapHome" + (isAnon ? "?anon=true" : "");
        fetch(mapHomeUrl, isAnon ? {
            method: "GET",
        } : {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
            },
            body: JSON.stringify({
                secret: session?.token?.secret,
                inCG: window.inCrazyGames
            }),
        })
        .then((res) => res.json())
        .then((data) => {
            setMapHome(data);
            setIsLoading(false);
            clearTimeout(backupMapHomeTimeout);
        })
        .catch(() => {
            clearTimeout(backupMapHomeTimeout);
            loadBackupFallback();
        });
    }, [session?.token?.secret]);

    useEffect(() => {
        refreshHome();
    }, [refreshHome]);

    // Track the .mapView content width via ResizeObserver. This replaces a
    // window 'resize' listener + per-render document.querySelector — both
    // were causing layout thrash on low-end devices when scrolling.
    useEffect(() => {
        const node = containerRef.current;
        if (!node) return;
        // Seed from current size so the first paint computes correctly.
        setContainerWidth(node.clientWidth);
        if (typeof ResizeObserver === 'undefined') return;
        let raf = 0;
        const ro = new ResizeObserver((entries) => {
            // Coalesce rapid notifications into a single state update.
            cancelAnimationFrame(raf);
            raf = requestAnimationFrame(() => {
                const entry = entries[entries.length - 1];
                const w = entry?.contentRect?.width ?? node.clientWidth;
                setContainerWidth((prev) => (Math.abs(prev - w) > 1 ? w : prev));
            });
        });
        ro.observe(node);
        return () => {
            cancelAnimationFrame(raf);
            ro.disconnect();
        };
    }, []);    function createMap(map) {
        if (!session?.token?.secret) {
            toast.error("Not logged in");
            return;
        }

        fetch(window.cConfig?.apiUrl + "/api/map/action", {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
            },
            body: JSON.stringify({
                action: makeMap.edit ? "edit" : "create",
                mapId: makeMap.mapId,
                secret: session?.token?.secret,
                name: map.name,
                description_short: map.description_short,
                description_long: map.description_long,
                data: map.data,
            }),
        })
        .then(async (res) => {
            let json;
            try {
                json = await res.json();
            } catch (e) {
                toast.error("Max file limit 30mb");
                setMakeMap({ ...makeMap, progress: false });
                return;
            }
            if (res.ok) {
                toast.success("Map " + (makeMap.edit ? "edited" : "created"));
                setMakeMap(initMakeMap);
                refreshHome();
            } else {
                setMakeMap({ ...makeMap, progress: false });
                toast.error(json.message);
            }
        })
        .catch(() => {
            setMakeMap({ ...makeMap, progress: false });
            toast.error("Unexpected Error creating map - 2");
        });
    }

    function heartMap(map) {
        if (!session?.token?.secret) {
            toast.error("Not logged in");
            return;
        }

        setHeartingMap(map.id);

        fetch(window.cConfig?.apiUrl + "/api/map/heartMap", {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
            },
            body: JSON.stringify({
                secret: session?.token?.secret,
                mapId: map.id,
            }),
        })
        .then(async (res) => {
            setHeartingMap("");
            let json;
            try {
                json = await res.json();
            } catch (e) {
                toast.error("Unexpected Error hearting map - 1");
                return;
            }
            if (res.ok && json.success) {
                toast(json.hearted ? text("heartedMap") : text("unheartedMap"), {
                    type: json.hearted ? 'success' : 'info'
                });

                const newHeartsCnt = json.hearts;
                // Clone, never mutate: MapTile is memoized on `map` by
                // reference, so editing the object in place updates nothing —
                // React compares the same reference and skips the tile. This
                // only ever appeared to work because inline per-render
                // closures used to break the memo for every tile anyway.
                const updated = { ...map, hearts: newHeartsCnt, hearted: json.hearted };
                const withUpdate = (m) => (m.id === map.id ? updated : m);

                setMapHome((prev) => {
                    const newMapHome = { ...prev };
                    Object.keys(newMapHome).forEach((section) => {
                        if (!Array.isArray(newMapHome[section])) return;
                        newMapHome[section] = newMapHome[section].map(withUpdate);

                        if (section === "likedMaps") {
                            if (json.hearted) {
                                newMapHome[section] = [...newMapHome[section], updated];
                            } else {
                                newMapHome[section] = newMapHome[section].filter((m) => m.id !== map.id);
                            }
                        }
                    });
                    return newMapHome;
                });

                if (searchResults.length > 0) {
                    setSearchResults((prev) => prev.map(withUpdate));
                }
            } else {
                toast.error(text(json.message || json.error || "unexpectedError"));
            }
        })
        .catch((e) => {
            setHeartingMap("");
            console.log(e);
            toast.error("Unexpected Error hearting map - 2");
        });
    }

    // ONE stable function per concern for the whole grid. The old inline
    // closures (`onClick={() => onMapClick(map)}` etc.) gave every tile fresh
    // props on every render, so MapTile's memo never held — a single expand
    // or keystroke re-rendered all ~230 mounted tiles (measured ~900ms per
    // click on a CPU-throttled dev build).
    const onMapClickRef = useRef(onMapClick);
    onMapClickRef.current = onMapClick;
    const handleTileSelect = useCallback((m) => onMapClickRef.current(m), []);
    const heartMapRef = useRef(heartMap);
    heartMapRef.current = heartMap;
    const handleTileHeart = useCallback((m) => heartMapRef.current(m), []);
    const handleTilePencil = useCallback((m) => {
        setMakeMap({
            ...initMakeMap,
            open: true,
            edit: true,
            mapId: m.id,
            name: m.name,
            description_short: m.description_short,
            description_long: m.description_long,
            data: m.data.map((loc) => JSON.stringify(loc)),
        });
    }, [setMakeMap, initMakeMap]);

    const hasResults = searchResults.length > 0 || Object.keys(mapHome)
        .filter((k) => k !== "message")
        .some((section) => {
            const mapsArray = Array.isArray(mapHome[section]) ? mapHome[section].filter(
                (map) =>
                    map.name?.toLowerCase().includes(searchTerm?.toLowerCase()) ||
                    map.description_short?.toLowerCase().includes(searchTerm?.toLowerCase()) ||
                    map.created_by_name?.toLowerCase().includes(searchTerm?.toLowerCase())
            ) : [];
            return mapsArray.length > 0;
        });

    const toggleSection = (sectionKey) => {
        setExpandedSections(prev => {
            const wasExpanded = !!prev[sectionKey];

            // Only scroll UP to the section header when going from expanded -> collapsed
            // and the header is above the viewport. Never scroll down (e.g. on "Show all").
            if (wasExpanded) {
                setTimeout(() => {
                    const sectionElement = document.getElementById(sectionKey + "_map_view_section");
                    if (!sectionElement) return;
                    const sectionTop = sectionElement.getBoundingClientRect().top;
                    if (sectionTop < 0) {
                        sectionElement.scrollIntoView({ behavior: "smooth", block: "start" });
                    }
                }, 100);
            }

            return {
                ...prev,
                [sectionKey]: !wasExpanded
            };
        });
    };

    const getRowsForSection = (section) => {
        if (section === "popular") return 4;
        if (section === "spotlight") return 1; // Spotlight should show 1 row by default
        return 2;
    };

    const getMapsPerRow = useCallback((section = "default") => {
        const isCountry = section === 'countryMaps';
        const winW = typeof window !== 'undefined' ? window.innerWidth : 1200;

        if (!containerWidth) {
            if (winW >= 1400) return isCountry ? 9 : 6;
            if (winW >= 1200) return isCountry ? 8 : 5;
            if (winW >= 1000) return isCountry ? 6 : 4;
            if (winW >= 800) return isCountry ? 5 : 3;
            return isCountry ? 3 : 2;
        }

        // ResizeObserver gives the content-box width already, so no padding
        // subtraction is needed here. Gap/min-width below must match the CSS.
        let gridGap;
        let minTileWidth;
        if (winW <= 480) {
            gridGap = 8;
            minTileWidth = isCountry ? 95 : 140;
        } else if (winW <= 800) {
            gridGap = isCountry ? 10 : 12;
            minTileWidth = isCountry ? 110 : 160;
        } else {
            gridGap = isCountry ? 12 : 16;
            minTileWidth = isCountry ? 125 : 160;
        }

        const tilesPerRow = Math.floor((containerWidth + gridGap) / (minTileWidth + gridGap));
        return Math.max(1, tilesPerRow);
    }, [containerWidth]);    if (makeMap.open) {
        return (
            <div className="mapView" ref={containerRef}>
                <div className="map-header">
                    <div className="map-header-left">
                        <button
                            onClick={() => setMakeMap({ ...makeMap, open: false })}
                            className="map-back-btn"
                        >
                            <FaArrowLeft /> {text("back")}
                        </button>
                        <h1 className="map-title">
                            {makeMap?.edit ? text("editMap") : text("makeMap")}
                        </h1>
                    </div>
                </div>
                <MakeMapForm map={makeMap} setMap={setMakeMap} createMap={createMap} />
            </div>
        );
    }

    return (
        <div className="mapView" ref={containerRef}>
            {/* Sticky Header Container */}
            <div className="map-sticky-header">
                {/* Header */}
                <div className="map-header">
                    <div className="map-header-left">
                        <button onClick={close} className="map-back-btn">
                            <FaArrowLeft /> {closeLabel || text("close")}
                        </button>
                        <h1 className="map-title">{text("maps")}</h1>
                    </div>
                    {session?.token?.secret && (
                        <button
                            onClick={() => setMakeMap({ ...makeMap, open: true })}
                            className="map-create-btn"
                        >
                            <FaPlus /> {text("makeMap")}
                        </button>
                    )}
                </div>

                {/* Search */}
                <div className="map-search-section">
                    <div className="map-search-container">
                        <FaSearch className="map-search-icon" />
                        <input
                            type="text"
                            placeholder={text("searchForMaps")}
                            className="map-search-input"
                            value={searchTerm}
                            onChange={(e) => setSearchTerm(e.target.value)}
                        />
                    </div>
                </div>

                {/* Game Options */}
                {showOptions && (
                    <div className="map-options">
                        {/* Street view mode dropdown — Moving / No Move / NMPZ
                            (nm/npz: neither / nm only / both). NMPZ explains
                            its acronym on hover. */}
                        <div className="map-option-mode">
                            <label htmlFor="svModeSelect">{text('mode')}</label>
                            <select
                                id="svModeSelect"
                                className="sv-mode-select"
                                // title on the SELECT: option-level titles don't
                                // render in most browsers, so the NMPZ acronym
                                // explains itself on the closed control instead
                                title={gameOptions.nm && gameOptions.npz ? text('nmpz') : undefined}
                                value={gameOptions.nm && gameOptions.npz ? 'nmpz' : gameOptions.nm ? 'noMove' : 'moving'}
                                onChange={(e) => {
                                    const v = e.target.value;
                                    setGameOptions({ ...gameOptions, nm: v !== 'moving', npz: v === 'nmpz' });
                                }}
                            >
                                <option value="moving">{text('moving')}</option>
                                <option value="noMove">{text('noMove')}</option>
                                <option value="nmpz" title={text('nmpz')}>NMPZ</option>
                            </select>
                        </div>

                        {/* Only the WorldGuessr Addons extension can hide labels on
                            Google's embed, so the toggle exists only when it marked
                            the page. No Move / NMPZ and ChinaGuessr don't use the
                            embed. hideRoadLabels is singleplayer-only (showTimerOption
                            is the singleplayer picker; the party's picker would show
                            a switch that does nothing): multiplayer stamps
                            showRoadName, which must not reach this. */}
                        {addonsInstalled && showTimerOption && !gameOptions.nm && gameOptions.location !== CHINA_SLUG && (
                        <div className="map-option-roads">
                            <label htmlFor="showRoadName">{text('showRoadName')}</label>
                            <input id="showRoadName"
                            type="checkbox" checked={!gameOptions.hideRoadLabels} onChange={(e) => {
                                setGameOptions({ ...gameOptions, hideRoadLabels: !e.target.checked })
                                gameStorage.setItem("hideRoadLabels", String(!e.target.checked));
                            }} />
                        </div>
                        )}

                        {showTimerOption && (
                        <div className="map-option-timer">
                            <label htmlFor="enableTimer">{text('enableTimer')}&nbsp;</label>
                            <input id="enableTimer"
                            name="enableTimer"
                            type="checkbox" checked={gameOptions.timePerRound > 0} onChange={(e) => {
                                setGameOptions({ ...gameOptions, timePerRound: e.target.checked ? 30 : 0 })
                            }} />
                            {gameOptions.timePerRound > 0 && (() => {
                                // Stops, not a linear range: the low end (0.1-5s)
                                // is a Blink round, see shared/game/blink.js. Shows
                                // the clock this screen actually runs; the stored
                                // value only changes when the slider is moved.
                                const stops = timerStops(allowBlink);
                                const secs = timerForMode(gameOptions.timePerRound, allowBlink);
                                return (
                                <div className="timer-slider">
                                    <input
                                        type="range"
                                        min="0"
                                        max={stops.length - 1}
                                        step="1"
                                        value={nearestTimerStopIndex(stops, secs)}
                                        onChange={(e) => setGameOptions({ ...gameOptions, timePerRound: stops[parseInt(e.target.value)] })}
                                    />
                                    <span className="timer-slider-value">
                                        {/* The number sits over a hidden copy of the widest stop, so "0.3s" vs "300s" never changes the row's width (it is centered, so any change shifts it). */}
                                        <span className="timer-slider-num">
                                            <span aria-hidden="true">{stops[stops.length - 1]}s</span>
                                            <span>{secs}s</span>
                                        </span>
                                        {/* Always laid out: a width that changes with the value made the slider reflow and flicker. */}
                                        <span style={{ visibility: allowBlink && isBlinkTimer(secs) ? 'visible' : 'hidden' }}> ({text('blink')})</span>
                                    </span>
                                </div>
                                );
                            })()}
                        </div>
                        )}
                    </div>
                )}

                {/* Category Pills Navigation */}
                <div className="map-category-pills">
                    <button className="map-category-pill" onClick={() => document.getElementById("spotlight_map_view_section")?.scrollIntoView({ behavior: 'smooth', block: 'start' })}>
                        {text("spotlight")}
                    </button>
                    <button className="map-category-pill" onClick={() => document.getElementById("popular_map_view_section")?.scrollIntoView({ behavior: 'smooth', block: 'start' })}>
                        {text("popular")}
                    </button>
                    <button className="map-category-pill" onClick={() => document.getElementById("recent_map_view_section")?.scrollIntoView({ behavior: 'smooth', block: 'start' })}>
                        {text("recent")}
                    </button>
                </div>
            </div>

            {/* Loading State */}
            {isLoading && (
                <div className="maps-loading">
                    <div className="maps-loading-spinner"></div>
                    <div className="maps-loading-text">{text("loading")}...</div>
                </div>
            )}

            {/* Content */}
            {!isLoading && (
                <>
                    {/* Singleplayer Mode Tiles */}
                    {showAllCountriesOption && (searchTerm.length === 0 ||
                      [text("allCountries"), !hideCountryGuessrModes && text("countryGuesser"), !hideCountryGuessrModes && text("continentGuesser")].some(
                        label => label && label?.toLowerCase().includes(searchTerm?.toLowerCase())
                      )) && (
                        <div className="singleplayer-mode-tiles">
                            {((searchTerm.length === 0) || text("allCountries")?.toLowerCase().includes(searchTerm?.toLowerCase())) && (
                                <MapTile
                                    bgImage={`url("${asset('/world-tile.jpg')}")`}
                                    map={{ name: text("allCountries"), slug: "all" }}
                                    onClick={() => onMapClick({ name: text("allCountries"), slug: "all" })}
                                    searchTerm={searchTerm}
                                />
                            )}
                            {!hideCountryGuessrModes && ((searchTerm.length === 0) || text("countryGuesser")?.toLowerCase().includes(searchTerm?.toLowerCase())) && (
                                <MapTile
                                    bgImage={`url("${asset('/flags-tile.jpg')}")`}
                                    map={{ name: text("countryGuesser"), slug: "__countryGuesser" }}
                                    onClick={() => onMapClick({ name: text("countryGuesser"), slug: "__countryGuesser" })}
                                    searchTerm={searchTerm}
                                />
                            )}
                            {!hideCountryGuessrModes && ((searchTerm.length === 0) || text("continentGuesser")?.toLowerCase().includes(searchTerm?.toLowerCase())) && (
                                <MapTile
                                    bgImage={`url("${asset('/continents-tile.jpg')}")`}
                                    map={{ name: text("continentGuesser"), slug: "__continentGuesser" }}
                                    onClick={() => onMapClick({ name: text("continentGuesser"), slug: "__continentGuesser" })}
                                    searchTerm={searchTerm}
                                />
                            )}
                        </div>
                    )}

                    {/* Map Sections */}
                    {hasResults ? (
                        // Ensure we have sections to iterate, and include "recent" if we have search results
                        (() => {
                            const sections = Object.keys(mapHome).filter((k) => k !== "message");
                            // Add "recent" if not present but we have search results
                            if (searchResults.length > 0 && !sections.includes("recent")) {
                                sections.push("recent");
                            }
                            return sections;
                        })()
                            .filter((k) => (!process.env.NEXT_PUBLIC_COOLMATH) || k !== "recent")
                            .map((section, si) => {
                                const mapsArray = section === "recent" && searchResults.length > 0
                                    ? searchResults
                                    : (Array.isArray(mapHome[section]) ? mapHome[section] : []).filter((map) => {
                                        const localizedName = (section === "countryMaps" && map.countryMap) ? nameFromCode(map.countryMap, lang) : map.name;
                                        return localizedName?.toLowerCase().includes(searchTerm.toLowerCase()) ||
                                            map.name?.toLowerCase().includes(searchTerm.toLowerCase()) ||
                                            map.description_short?.toLowerCase().includes(searchTerm.toLowerCase()) ||
                                            map.created_by_name?.toLowerCase().includes(searchTerm?.toLowerCase());
                                    });

                                if (mapsArray.length === 0) return null;

                                // "recent" used to be hardcoded always-expanded — with 100
                                // maps in it, that alone dominated the open-the-modal commit.
                                // It now collapses like every section; search results shown
                                // through it stay fully visible.
                                const isExpanded = expandedSections[section] || (section === "recent" && searchResults.length > 0);
                                const rows = getRowsForSection(section);
                                const mapsPerRow = getMapsPerRow(section);
                                
                                let defaultMaxMaps = rows * mapsPerRow;
                                if (mapsArray.length > mapsPerRow && mapsArray.length < defaultMaxMaps) {
                                    defaultMaxMaps = Math.floor(mapsArray.length / mapsPerRow) * mapsPerRow;
                                } else if (mapsArray.length <= mapsPerRow) {
                                    defaultMaxMaps = mapsArray.length;
                                }

                                const shouldShowExpandButton = mapsArray.length > defaultMaxMaps && !(section === "recent" && searchResults.length > 0);
                                const displayedMaps = isExpanded ? mapsArray : mapsArray.slice(0, defaultMaxMaps);

                                return (
                                    <div key={si} className={`map-section${section === "spotlight" ? " map-section--spotlight" : ""}${section === "popular" ? " map-section--popular" : ""}`}>
                                        <h2
                                            id={section + "_map_view_section"}
                                            className="map-section-title"
                                        >
                                            {text(section)}
                                            {["myMaps", "likedMaps", "reviewQueue"].includes(section) &&
                                             ` (${mapsArray.length})`}
                                        </h2>
                                        <div className="map-section-container">
                                            <div className={`map-grid${section === 'countryMaps' ? ' country-maps' : ''}`}>
                                                {displayedMaps.map((map, i) => {
                                                    return (<MapTile
                                                        key={map.id || i}
                                                        map={map}
                                                        displayName={(section === "countryMaps" && map.countryMap)
                                                            ? nameFromCode(map.countryMap, lang)
                                                            : undefined}
                                                        canHeart={session?.token?.secret && heartingMap !== map.id}
                                                        onSelect={handleTileSelect}
                                                        country={map.countryMap}
                                                        searchTerm={searchTerm}
                                                        secret={session?.token?.secret}
                                                        refreshHome={refreshHome}
                                                        showEditControls={
                                                            (map.yours && section === "myMaps") ||
                                                            session?.token?.staff
                                                        }
                                                        showReviewOptions={
                                                            session?.token?.staff && section === "reviewQueue"
                                                        }
                                                        onPencilClick={handleTilePencil}
                                                        onHeart={handleTileHeart}
                                                    />
                                                    );
                                                })}
                                            </div>

                                            {shouldShowExpandButton && (
                                                <button
                                                    className="show-more-btn"
                                                    onClick={() => toggleSection(section)}
                                                >
                                                    {isExpanded ? (
                                                        <>
                                                            <FaChevronUp />
                                                            {text("showLess")}
                                                        </>
                                                    ) : (
                                                        <>
                                                            <FaChevronDown />
                                                            {text("showAll")}
                                                        </>
                                                    )}
                                                </button>
                                            )}
                                        </div>
                                    </div>
                                );
                            })
                    ) : searchLoading ? (
                        <div className="maps-loading">
                            <div className="maps-loading-spinner"></div>
                            <div className="maps-loading-text">{text("loading")}...</div>
                        </div>
                    ) : (
                        <div className="no-results">
                            <FaMapMarkedAlt className="no-results-icon" />
                            <h3 className="no-results-title">{text("noResultsFound")}</h3>
                            <p className="no-results-text">
                                Try adjusting your search terms or browse our featured maps.
                            </p>
                        </div>
                    )}
                </>
            )}
        </div>
    );
}