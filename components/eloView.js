import { formatWinRate, visibleStreak } from "../shared/profile/series";
import { ProfileScore } from "./profileScore";
import { useTranslation } from '@/components/useTranslations'
import { getActiveLeagues, resolveLeague } from "./utils/leagues";
import { useEffect, useRef, useState } from "react";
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
function AnimatedRating({ target, unit }) {
    const [shown, setShown] = useState(target);
    const last = useRef(target);

    useEffect(() => {
        const from = last.current;
        if (from === target) return;
        if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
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

    return <ProfileScore value={target} shown={shown} unit={unit} />;
}

// The league badges, evenly spaced on one bar that fills up to the player's rating.
function LeagueTrack({ leagues, current, rating, nextLabel }) {
    const [hovered, setHovered] = useState(null);
    const index = Math.max(0, leagues.findIndex(league => league.name === current.name));
    const next = leagues[index + 1];
    const within = next
        ? Math.min(1, Math.max(0.08, (rating - leagues[index].min) / (next.min - leagues[index].min)))
        : 0;

    // Peak at each threshold, then ease to the precise rating.
    const travel = index === 0 ? 0 : next ? 600 : 800;

    return (
        <div className="elo-track" role="list" style={{ '--count': leagues.length, '--travel': `${travel}ms` }}>
            <div className="elo-bar elo-track-line"
                 style={{ '--index': index, '--within': within }}
                 title={nextLabel || undefined}>
                <i />
            </div>
            {leagues.map((league, position) => {
                const isCurrent = league.name === current.name;
                const isLegend = league.name === LEGEND_NAME;
                return (
                    <div key={league.name} role="listitem" aria-current={isCurrent}
                         className={position <= index ? 'elo-reached' : undefined}
                         style={{ '--arrival': `${position * travel / Math.max(index, 1)}ms` }}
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

function WinStreak({ streak }) {
    const { t } = useTranslation("common");
    const [best, setBest] = useState(false);
    const record = <>🏆 {t('bestWinStreak')} <strong>{streak.best}</strong></>;
    if (!streak.current) return <span className="elo-streak">{record}</span>;
    return (
        <button type="button" className="elo-streak" aria-pressed={best}
                aria-label={`${t('winStreak')} ${streak.current}, ${t('bestStreakLabel')} ${streak.best}`}
                onPointerEnter={e => { if (e.pointerType === 'mouse') setBest(true); }}
                onPointerLeave={e => { if (e.pointerType === 'mouse') setBest(false); }}
                onClick={() => setBest(value => !value)}
                onBlur={() => setBest(false)}>
            <span hidden={best}>🔥 <strong>{streak.current}</strong> {t('winStreak')}</span>
            <span hidden={!best}>{record}</span>
        </button>
    );
}

function RankRibbon({ rank, label, team }) {
    const ribbon = RIBBONS.find(step => rank <= step.upTo) || RIBBONS[RIBBONS.length - 1];
    const number = rank.toLocaleString();
    return (
        <div className="elo-ribbon">
            <div style={{ '--ribbon-top': ribbon.top, '--ribbon-bottom': ribbon.bottom, color: ribbon.text, '--characters': number.length + 1 }}>
                <div>
                    <span>{label}</span>
                    <strong key={team} className="elo-rise">#{number}</strong>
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
    if (!eloData) return null;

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

    const wins = (team ? eloData.team2v2_wins : eloData.duels_wins) || 0;
    const losses = (team ? eloData.team2v2_losses : eloData.duels_losses) || 0;
    // Ties are left out: the win rate is wins against losses only.
    const games = wins + losses;
    const streak = visibleStreak(team ? eloData.winStreak2v2 : eloData.winStreak);

    return (
        <div className="player-dashboard">
            <div className="player-summary elo-summary">
                <div className="elo-switch" data-team={team}>
                    {[false, true].map(value => (
                        <button key={String(value)} type="button" aria-pressed={team === value}
                                onClick={() => setTeam(value)}>
                            {value ? '2v2' : '1v1'}
                        </button>
                    ))}
                </div>

                {rated ? (
                    <AnimatedRating target={rating} unit={text('elo')} />
                ) : (
                    <div className="elo-unrated elo-rise">{text('eloUnrated2v2')}</div>
                )}

                <div className="elo-banner-record">
                    {/* W and L are the players' own words for a win and a loss, in every language. */}
                    <div className="elo-versus">
                        <strong key={`w${team}`} className="elo-rise" title={text('eloWins')}>{wins} W</strong>
                        <div>
                            <i style={{ flexGrow: games ? wins / games : 0 }} />
                            <i style={{ flexGrow: games ? losses / games : 0 }} />
                        </div>
                        <strong key={`l${team}`} className="elo-rise" title={text('eloLosses')}>{losses} L</strong>
                    </div>
                    <div key={`rate${team}`} className="elo-record-stats elo-rise">
                        <span className="elo-winrate">
                            {text(streak ? 'shortWinRate' : 'win_rate')} <strong>{formatWinRate(wins, losses)}</strong>
                        </span>
                        {streak && <WinStreak streak={streak} />}
                    </div>
                </div>

                {/* The rank hangs from the card's top corner as a ribbon. It stays
                    in place when the switch flips; only its number changes. */}
                {rated && rank > 0 && (
                    <RankRibbon rank={rank} label={text('globalRank')} team={team} />
                )}

                <div className="elo-leagues" data-folded={team} aria-hidden={team} aria-label={text('leagues')}>
                    <div>
                        <LeagueTrack leagues={leagues} current={current} rating={eloData.elo}
                            nextLabel={next && text('eloToNext', { points: next.min - eloData.elo, league: next.name })} />
                    </div>
                </div>
            </div>

            <XPGraph session={session} mode="elo" isPublic={isPublic} username={username} team={team} />
        </div>
    );
}
