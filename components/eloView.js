import { useTranslation } from '@/components/useTranslations'
import { getActiveLeagues, resolveLeague } from "./utils/leagues";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import XPGraph from "./XPGraph";

export { resolveLeague };

/** Legend is the only tier dark enough to need light text on its own colour. */
const LEGEND_NAME = 'Legend';

// The rank ribbon's colour, by how high the rank is: gold, silver, bronze, then
// slate. The text is a dark shade of the ribbon's own colour, never black.
const RIBBONS = [
    { upTo: 100, top: '#ffe45c', bottom: '#f5b400', text: '#6b4700' },
    { upTo: 1000, top: '#f4f7f9', bottom: '#c3ccd4', text: '#44515c' },
    { upTo: 10000, top: '#e7a35c', bottom: '#bf6f26', text: '#4d2705' },
    { upTo: Infinity, top: '#73889c', bottom: '#54687b', text: '#eef3f7' },
];

// Rolls the shown number from its last value to the new one.
function useCountUp(target) {
    const [shown, setShown] = useState(target);
    const last = useRef(target);

    useEffect(() => {
        const from = last.current;
        if (typeof target !== 'number' || typeof from !== 'number') {
            last.current = target;
            setShown(target);
            return;
        }
        let frame;
        const start = performance.now();
        const tick = (now) => {
            const progress = Math.min(1, (now - start) / 500);
            const value = Math.round(from + (target - from) * (1 - Math.pow(1 - progress, 3)));
            last.current = value;
            setShown(value);
            if (progress < 1) frame = requestAnimationFrame(tick);
        };
        frame = requestAnimationFrame(tick);
        return () => cancelAnimationFrame(frame);
    }, [target]);

    return shown;
}

// The league badges, evenly spaced on one bar that fills up to the player's rating.
function LeagueTrack({ leagues, current, rating, nextLabel }) {
    const [hovered, setHovered] = useState(null);
    const index = leagues.findIndex(league => league.name === current.name);
    const next = leagues[index + 1];
    // Never under 8%, so the first points in a league still show on the bar.
    const within = next
        ? Math.min(1, Math.max(0.08, (rating - leagues[index].min) / (next.min - leagues[index].min)))
        : 0;

    return (
        <div className="elo-track" role="list" style={{ '--count': leagues.length }}>
            <div className={`elo-bar elo-track-line${next ? '' : ' elo-track-line--full'}`}
                 style={{ '--index': index, '--within': within }}
                 title={nextLabel || undefined}>
                <i />
            </div>
            {leagues.map(league => {
                const isCurrent = league.name === current.name;
                const isLegend = league.name === LEGEND_NAME;
                return (
                    <div key={league.name} role="listitem" aria-current={isCurrent}
                         onMouseEnter={() => setHovered(league.name)}
                         onMouseLeave={() => setHovered(null)}>
                        <div
                            className={`s1-league-tile${isCurrent ? ' s1-league-tile--current' : ''}${isLegend ? ' s1-league-tile--legend' : ''}`}
                            style={{ backgroundColor: league.color }}
                        >
                            {league.emoji}
                            {isCurrent && <div className="elo-track-shine" />}
                        </div>
                        <strong className={isLegend ? 'elo-track-legend' : undefined}>{league.name}</strong>
                        {/* Threshold chip. Absolutely positioned and
                            pointer-events:none (see the CSS): at four digits
                            it is wider than the square it labels. */}
                        {league.min > 0 && (
                            <div
                                className={`elo-badge s1-league-threshold${hovered === league.name ? ' s1-league-threshold--shown' : ''}${isLegend ? ' s1-league-threshold--legend' : ''}`}
                                style={{ backgroundColor: league.color }}
                            >
                                {league.min} ELO
                            </div>
                        )}
                    </div>
                );
            })}
        </div>
    );
}

// The rank on a ribbon. The ribbon is as wide as its text; that width is
// measured and set as a number, so it glides to its new size when the rank changes.
function RankRibbon({ rank, label, team }) {
    const ribbon = RIBBONS.find(step => rank <= step.upTo) || RIBBONS[RIBBONS.length - 1];
    const content = useRef(null);
    const [width, setWidth] = useState(null);
    useLayoutEffect(() => setWidth(content.current.offsetWidth), [rank, label]);

    return (
        <div className="elo-ribbon">
            <div style={{ '--ribbon-top': ribbon.top, '--ribbon-bottom': ribbon.bottom, color: ribbon.text, width: width ?? undefined }}>
                <div ref={content}>
                    <span>{label}</span>
                    <strong key={team} className="elo-rise">#{rank.toLocaleString()}</strong>
                </div>
            </div>
        </div>
    );
}

export default function EloView({ eloData, session, isPublic = false, username = null }) {
    const { t: text } = useTranslation("common");
    const [team, setTeam] = useState(false);

    const rating = team ? eloData?.elo2v2 : eloData?.elo;
    const rated = typeof rating === 'number';
    const shownRating = useCountUp(rated ? rating : null);
    if (!eloData) return null;

    const otherRating = team ? eloData.elo : eloData.elo2v2;
    const rank = team ? eloData.rank2v2 : eloData.rank;
    // Leagues belong to ranked 1v1 only, so the track always reads the 1v1
    // rating. Server-provided league wins over the local cutoff table.
    // api/eloRank.js returns the whole resolved object as `league`; older
    // payloads have none and fall through to the bundled table.
    const current = resolveLeague(eloData.elo, eloData.league);
    // getActiveLeagues(), never a hardcoded table: it returns the RatingConfig
    // override when one is installed, else the v2 table.
    const leagues = Object.values(getActiveLeagues());
    const next = leagues[leagues.findIndex(league => league.name === current.name) + 1];
    // The badge's emoji and colour come from the active table.
    const tier = leagues.find(league => league.name === current.name) || current;

    const wins = (team ? eloData.team2v2_wins : eloData.duels_wins) || 0;
    const losses = (team ? eloData.team2v2_losses : eloData.duels_losses) || 0;
    // Ties are left out: the win rate is wins against losses only.
    const winRate = wins + losses > 0 ? `${Math.round(1000 * wins / (wins + losses)) / 10}%` : null;

    return (
        <div className="elo-view">
            <div className="elo-switch" data-team={team}>
                {[false, true].map(value => (
                    <button key={String(value)} type="button" aria-pressed={team === value}
                            onClick={() => setTeam(value)}>
                        {value ? '2v2' : '1v1'}
                    </button>
                ))}
            </div>

            <div>
                {/* The rating, the record, and the rank ribbon. */}
                <div className="elo-card elo-banner" style={{ '--aura': team ? 'transparent' : tier.color }}>
                    {rated ? (
                        <div className="elo-rating-slot">
                            <div className="elo-rating">
                                {/* The hidden copy holds the number's final width, so
                                    nothing beside it twitches while the number rolls. */}
                                <span className="elo-rating-number">
                                    <span>{shownRating ?? rating}</span>
                                    <span aria-hidden="true">{rating}</span>
                                </span>
                                <small>{text('elo')}</small>
                            </div>
                            {/* In the one-row layout a hidden copy of the other side's
                                rating holds the column's width, so the bar beside it
                                keeps its size when the switch flips. */}
                            {typeof otherRating === 'number' && (
                                <div className="elo-rating elo-rating-other" aria-hidden="true">
                                    {otherRating}<small>{text('elo')}</small>
                                </div>
                            )}
                        </div>
                    ) : (
                        <div className="elo-unrated elo-rise">{text('eloUnrated2v2')}</div>
                    )}

                    <div className="elo-banner-record">
                        {/* W and L are the players' own words for a win and a loss, in every language. */}
                        <div className="elo-versus">
                            <strong key={`w${team}`} className="elo-rise" title={text('eloWins')}>{wins} W</strong>
                            <div><i style={{ flexGrow: wins }} /><i style={{ flexGrow: losses }} /></div>
                            <strong key={`l${team}`} className="elo-rise" title={text('eloLosses')}>{losses} L</strong>
                        </div>
                        {winRate && (
                            <div key={`rate${team}`} className="elo-winrate elo-rise">{text('win_rate')} <strong>{winRate}</strong></div>
                        )}
                    </div>

                    {/* The rank hangs from the card's top corner as a ribbon. It stays
                        in place when the switch flips; only its number changes. */}
                    {rated && rank > 0 && (
                        <RankRibbon rank={rank} label={text('globalRank')} team={team} />
                    )}
                </div>

                {/* Stays mounted so it can fold away and back when the switch flips. */}
                <div className="elo-leagues" data-folded={team} aria-hidden={team}>
                    {/* A plain wrapper folds to zero height; the card's own padding cannot. */}
                    <div>
                        <div className="elo-card">
                            <h2>{text('leagues')}</h2>
                            <LeagueTrack leagues={leagues} current={current} rating={eloData.elo}
                                         nextLabel={next && text('eloToNext', { points: next.min - eloData.elo, league: next.name })} />
                        </div>
                    </div>
                </div>
            </div>

            {rated && <XPGraph session={session} mode="elo" isPublic={isPublic} username={username} team={team} />}
        </div>
    );
}
