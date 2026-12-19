import { formatWinRate, visibleStreak } from "../shared/profile/series";
import { ProfileScore } from "./profileScore";
import { useTranslation } from '@/components/useTranslations'
import { getActiveLeagues, resolveLeague } from "./utils/leagues";
import { useState } from "react";
import XPGraph from "./XPGraph";
import GlobalRank from "./globalRank";

export { resolveLeague };

/** Legend is the only tier dark enough to need light text on its own colour. */
const LEGEND_NAME = 'Legend';

// The league badges, evenly spaced on one bar that fills up to the player's rating.
function LeagueTrack({ leagues, current, rating, nextLabel }) {
    const [hovered, setHovered] = useState(null);
    const index = Math.max(0, leagues.findIndex(league => league.name === current.name));
    const next = leagues[index + 1];
    const within = next
        ? Math.min(1, Math.max(0.08, (rating - leagues[index].min) / (next.min - leagues[index].min)))
        : 0;

    return (
        <div className="elo-track" role="list" style={{ '--count': leagues.length }}>
            {/* One thin line from the first badge to the last, filled up to the rating. */}
            <div className="elo-track-line" title={nextLabel || undefined}
                 style={{ '--milestone': `${100 * index / (leagues.length - 1)}%`, '--within': within }}>
                <i />
            </div>
            {leagues.map((league, position) => {
                const isCurrent = league.name === current.name;
                const isLegend = league.name === LEGEND_NAME;
                return (
                    <div key={league.name} role="listitem" aria-current={isCurrent}
                         className={position <= index ? 'elo-reached' : undefined}
                         onMouseEnter={() => setHovered(league.name)}
                         onMouseLeave={() => setHovered(null)}>
                        <span className={`elo-stop${isCurrent ? ' elo-stop--current' : ''}${isLegend ? ' elo-stop--legend' : ''}`}
                              style={{ '--league': league.color }}>
                            <i>{league.emoji}</i>
                        </span>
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
    const record = <><strong>🏆 {streak.best}</strong> {t('bestWinStreak')}</>;
    if (!streak.current) return <span className="elo-streak">{record}</span>;
    return (
        <button type="button" className="elo-streak" aria-pressed={best}
                aria-label={`${t('winStreak')} ${streak.current}, ${t('bestStreakLabel')} ${streak.best}`}
                onPointerEnter={e => { if (e.pointerType === 'mouse') setBest(true); }}
                onPointerLeave={e => { if (e.pointerType === 'mouse') setBest(false); }}
                onClick={() => setBest(value => !value)}
                onBlur={() => setBest(false)}>
            <span hidden={best}><strong>🔥 {streak.current}</strong> {t('winStreak')}</span>
            <span hidden={!best}>{record}</span>
        </button>
    );
}

// Wins green, draws white, losses red. The draw count shows only while the white
// part is hovered, or after a tap on it.
function RecordBar({ wins, draws, losses }) {
    const [open, setOpen] = useState(false);
    const games = wins + draws + losses;
    const middle = `${100 * (wins + draws / 2) / games}%`;
    return (
        <div className="elo-record-track" data-open={open}>
            <div className="elo-record-bar">
                <i className="elo-wins" style={{ flexGrow: wins / games }} />
                <i className="elo-draws" style={{ flexGrow: draws / games }} />
                <i className="elo-losses" style={{ flexGrow: losses / games }} />
            </div>
            {draws > 0 && (
                <>
                    {/* The white part can be a few pixels wide, so its hover area is wider. */}
                    <span className="elo-draws-hit"
                          style={{ left: middle, width: `max(18px, ${100 * draws / games}%)` }}
                          onPointerEnter={e => { if (e.pointerType === 'mouse') setOpen(true); }}
                          onPointerLeave={e => { if (e.pointerType === 'mouse') setOpen(false); }}
                          onClick={() => setOpen(value => !value)} />
                    <span className="elo-draws-tip" data-open={open} style={{ left: middle }}>
                        {draws} D
                    </span>
                </>
            )}
        </div>
    );
}

export default function EloView({ eloData, session, isPublic = false, username = null }) {
    const { t: text } = useTranslation("common");
    const [team, setTeam] = useState(false);
    // The 1v1/2v2 fades play only once the switch has been used, so opening
    // the tab runs one entrance instead of a fade inside a fade.
    const [switched, setSwitched] = useState(false);

    const rating = team ? eloData?.elo2v2 : eloData?.elo;
    const rated = typeof rating === 'number';
    // 1v1 and 2v2 share one size, set by the longer rating, so the switch
    // never resizes the number.
    const sizeDigits = Math.max(...[eloData?.elo, eloData?.elo2v2]
        .filter((n) => typeof n === 'number').map((n) => n.toLocaleString().length), 0);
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
    const draws = (team ? eloData.team2v2_tied : eloData.duels_tied) || 0;
    // Draws are on the bar but not in the win rate, which is wins against losses.
    const games = wins + losses + draws;
    const teamGames = (eloData.team2v2_wins || 0) + (eloData.team2v2_losses || 0) + (eloData.team2v2_tied || 0);
    const streak = visibleStreak(team ? eloData.winStreak2v2 : eloData.winStreak);

    return (
        <div className="player-dashboard">
            <div className="player-summary elo-summary" data-team={team} data-switched={switched || undefined} style={{ '--aura': team ? '#3fc1b0' : current.color }}>
                <div className="elo-top">
                    <div className="elo-switch" data-team={team}>
                        {[false, true].map(value => (
                            <button key={String(value)} type="button" aria-pressed={team === value}
                                    onClick={() => { if (value !== team) { setTeam(value); setSwitched(true); } }}>
                                {value ? '2v2' : '1v1'}
                            </button>
                        ))}
                    </div>
                </div>
                {rated && rank > 0 && <GlobalRank rank={rank} team={team} />}

                {/* The league's name is 1v1 only: 2v2 has no leagues. */}
                <div className="elo-hero">
                    <div>
                        {rated ? (
                            <ProfileScore value={rating} unit={text('elo')} sizeDigits={sizeDigits} />
                        ) : (
                            <div className="elo-unrated elo-rise">{text(isPublic ? 'eloUnrated2v2Public' : 'eloUnrated2v2')}</div>
                        )}
                        {!team && (
                            <strong key="league" className={`elo-hero-league elo-rise${current.name === LEGEND_NAME ? ' elo-track-legend' : ''}`}>
                                {current.name}
                            </strong>
                        )}
                    </div>
                </div>

                {/* Before a first ranked 2v2 the invitation is the whole card. */}
                {(rated || !team) && <div className="elo-banner-record">
                    {/* W and L are the players' own words for a win and a loss, in every language. */}
                    {games ? (
                        <>
                            {/* Wins and losses at the two ends of one bar, the win rate under it. */}
                            <div className="elo-versus">
                                <strong key={`w${team}`} className="elo-rise" title={text('eloWins')}>{wins} W</strong>
                                <RecordBar wins={wins} draws={draws} losses={losses} />
                                <strong key={`l${team}`} className="elo-rise" title={text('eloLosses')}>{losses} L</strong>
                            </div>
                            <div key={`rate${team}`} className="elo-record-stats elo-rise">
                                <span className="elo-winrate"><strong>{formatWinRate(wins, losses)}</strong> {text('win_rate')}</span>
                                {team && <span className="elo-winrate"><strong>{teamGames.toLocaleString()}</strong> {text('profileGames')}</span>}
                                {streak && <WinStreak streak={streak} />}
                            </div>
                        </>
                    ) : (
                        <div key={`none${team}`} className="elo-no-games elo-rise">{text('noGamesPlayed')}</div>
                    )}
                </div>}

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
