import { useState, useEffect } from 'react';
import { useTranslation } from '@/components/useTranslations';
import formatTime from '../utils/formatTime';
import { timeAgo } from '@/shared/time/timeAgo';
import styles from '../styles/gameHistory.module.css';
import Link from 'next/link';
import { FiChevronDown, FiSearch, FiSliders } from 'react-icons/fi';
import CountryFlag from './utils/countryFlag';
import { cachedNameGlowProps } from './utils/usernameWithFlag';
import { quizOf, MODE_LABEL_KEYS } from './modes/quizClient';
import { GAME_TYPES, historyFilters, historyType, canOpenHistory, raceHistory } from '../shared/modes/history.js';
import nameFromCode from './utils/nameFromCode';

/**
 * A name in the history list, wearing its owner's CURRENT glow.
 *
 * Current, not the one they wore during that match: api/gameHistory.js resolves
 * the sku live by accountId rather than reading it off the frozen Game document,
 * because a cosmetic is identity and a Game is a result.
 *
 * Animated, cached (Aug 11, same ruling as the leaderboards) — a page holds up
 * to fifty games but only names wearing an ANIMATED sku move, a handful at
 * most. The glow is additive, so the cyan profile-link fill these names carry
 * is untouched; only the halo is new.
 */
function HistoryName({ name, glow }) {
  const props = cachedNameGlowProps(glow);
  if (!props) return name;
  return <span className={props.className} style={props.style}>{name}</span>;
}

export default function GameHistory(props) {
  const { t: text } = useTranslation("common");
  const [gameType, setGameType] = useState('');
  const { targetUserData } = props;
  const [counts, setCounts] = useState(null);
  const filters = historyFilters(counts || {});
  const totalGames = filters.find(filter => filter.value === gameType)?.count;
  const [search, setSearch] = useState('');
  const [player, setPlayer] = useState('');

  useEffect(() => {
    const timer = setTimeout(() => setPlayer(search.trim()), search.trim() ? 300 : 0);
    return () => clearTimeout(timer);
  }, [search]);

  return (
    <div className={styles.gameHistory}>
      <div className={styles.gameHistoryHeader}>
        <h3>
          {targetUserData ? (
            <span style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
              Game History for {targetUserData.username}
              {targetUserData.countryCode && <CountryFlag countryCode={targetUserData.countryCode} style={{ fontSize: '0.9em' }} />}
            </span>
          ) : text('gameHistory')}
        </h3>
        {targetUserData && (
          <div className="mod-user-info" style={{
            fontSize: '0.9rem',
            color: '#666',
            marginTop: '5px',
            display: 'flex',
            gap: '15px',
            flexWrap: 'wrap'
          }}>
            <span>1v1 Elo: {targetUserData.elo}</span>
            <span>2v2 Elo: {targetUserData.elo2v2 ?? '—'}</span>
            <span>Total XP: {targetUserData.totalXp?.toLocaleString()}</span>
            <span>Games: {targetUserData.totalGamesPlayed}</span>
            <span>Joined: {new Date(targetUserData.created_at).toLocaleDateString()}</span>
            {targetUserData.banned && <span style={{color: '#f44336', fontWeight: 'bold'}}>BANNED</span>}
            {targetUserData.staff && <span style={{color: '#2196f3', fontWeight: 'bold'}}>STAFF</span>}
          </div>
        )}
        <span className={styles.totalGames}>
          {counts && text('totalGames', { count: totalGames })}
        </span>
      </div>
      {!props.targetUserId && (
        <div className={styles.controls}>
          <label className={styles.searchBox}>
            <FiSearch aria-hidden />
            <input
              className={styles.playerSearch}
              type="search"
              aria-label={text('historySearchOpponent')}
              placeholder={text('historySearchOpponent')}
              value={search}
              maxLength={64}
              autoCapitalize="none"
              spellCheck={false}
              onChange={event => setSearch(event.target.value)}
            />
          </label>
          <label className={styles.typeFilter} data-active={!!gameType}>
            <FiSliders aria-hidden />
            <span>{text(GAME_TYPES[gameType]?.labelKey || 'historyAllGames')}</span>
            <FiChevronDown aria-hidden />
            <select aria-label={text('gameType')} value={gameType} onChange={event => setGameType(event.target.value)}>
              {filters.map(({ value, labelKey, count }) => (
                <option key={value} value={value}>{text(labelKey)} ({count.toLocaleString()})</option>
              ))}
            </select>
          </label>
        </div>
      )}
      <HistoryResults key={gameType + ':' + player} {...props} player={player} gameType={gameType} onCounts={setCounts} />
    </div>
  );
}

function HistoryResults({ player, gameType, onCounts, session, onGameClick, targetUserId = null, page = null, setPage = null, selectable = false, selectedGameIds = [], onToggleGame = null }) {
  const { t: text, lang } = useTranslation("common");
  const [games, setGames] = useState([]);
  const [loading, setLoading] = useState(true);

  // Use external page state if provided, otherwise use internal state
  const [internalPage, setInternalPage] = useState(1);
  const currentPage = page !== null ? page : internalPage;
  const setCurrentPage = setPage !== null ? setPage : setInternalPage;

  const [pagination, setPagination] = useState({
    currentPage: 1,
    totalPages: 1,
    totalGames: 0,
    hasNextPage: false,
    hasPrevPage: false
  });

  const secret = session?.token?.secret;
  useEffect(() => {
    if (!secret || !window.cConfig?.apiUrl) return;
    const controller = new AbortController();
    const fetchGames = async () => {
      setLoading(true);
      try {
        const response = await fetch(window.cConfig.apiUrl + '/api/gameHistory', {
          method: 'POST',
          signal: controller.signal,
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            secret,
            ...(targetUserId && { targetUserId }),
            player,
            gameType,
            page: currentPage,
            limit: 10
          }),
        });

        if (response.ok) {
          const data = await response.json();
          if (controller.signal.aborted) return;
          onCounts(data.typeCounts || {});
          setGames(data.games);
          setPagination(data.pagination);
        } else {
          console.error('Failed to fetch game history');
          setGames([]);
        }
      } catch (error) {
        if (controller.signal.aborted) return;
        console.error('Error fetching game history:', error);
        setGames([]);
      } finally {
        setLoading(false);
      }
    };
    fetchGames();
    return () => controller.abort();
  }, [secret, targetUserId, currentPage, player, gameType, onCounts]);

  // targetUserId is the staff-only mod dashboard path: moderators need the
  // exact timestamp, players keep the relative "3 hours ago".
  const formatDate = (dateString) => targetUserId
    ? new Date(dateString).toLocaleString()
    : timeAgo(text, dateString);

  // Roster names for team games: profile link for account-bearing players
  // (bots/guests render as plain text — same convention as the ranked
  // opponent cell), flag when set.
  const renderRoster = (roster) => roster.map((p, i) => (
    <span key={i} style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
      {p.accountId ? (
        <Link
          href={`/user?u=${encodeURIComponent(p.username)}`}
          onClick={(e) => e.stopPropagation()}
          target="_blank"
          style={{ color: 'cyan', textDecoration: 'underline', cursor: 'pointer' }}
        >
          <HistoryName name={p.username} glow={p.nameGlow} />
        </Link>
      ) : (
        <span><HistoryName name={p.username} glow={p.nameGlow} /></span>
      )}
      {p.countryCode && <CountryFlag countryCode={p.countryCode} style={{ fontSize: '0.9em' }} />}
    </span>
  ));

  const getLocationDisplay = (location, settings) => {
    if (quizOf(settings?.mode)) return text(MODE_LABEL_KEYS[settings.mode]);
    if (settings?.countryGuesser) {
      if (settings.countryGuessrSubMode === 'continent') return text('continentGuesser') || 'Continent Guesser';
      return text('countryGuesser') || 'Country Guesser';
    }
    if (location === 'all') return text('worldwide');
    // Handle country codes (2-letter uppercase codes)
    if (location && location.length === 2 && location === location.toUpperCase()) {
      // This could be enhanced to return actual country names
      return location;
    }
    // For community maps and other custom locations, return the name as-is
    return location || text('unknown');
  };


  if (loading) {
    return (
      <div className={styles.gameHistoryLoading}>
        <div className={styles.loadingSpinner}></div>
        <p>{text('loadingGameHistory')}</p>
      </div>
    );
  }

  if (games.length === 0 && (player || gameType)) {
    return <div className={styles.gameHistoryEmpty}>{text('noResultsFound')}</div>;
  }

  if (games.length === 0) {
    return (
      <div className={styles.gameHistoryEmpty}>
        <div className={styles.emptyState}>
          <span className={styles.emptyIcon}>🎮</span>
          <h3>{text('noGamesPlayed')}</h3>
          <p>{text('startPlayingToSeeHistory')}</p>
        </div>
      </div>
    );
  }

  return (
    <>
      <div className={styles.gamesList}>
        {games.map((game) => {
          const gameTypeInfo = GAME_TYPES[historyType(game)] || { icon: '🎮', color: '#757575' };
          const canOpen = canOpenHistory(game) && !(targetUserId && game.userStats?.race);
          const race = raceHistory(game, text, code => nameFromCode(code, lang));
          // Team games — BOTH kinds: party team mode (settings.teamGame) and
          // matchmade 2v2 duels (gameType '2v2', which never sets the
          // party-only flag).
          const isTeamGame = game.settings?.teamGame || game.gameType === '2v2';

          return (
            <div
              key={game.gameId}
              className={!canOpen ? `${styles.gameItem} ${styles.race}` : styles.gameItem}
              onClick={canOpen ? () => onGameClick(game) : undefined}
            >
              {/* Mod-only: flag this game as suspicious evidence for a ban (ranked duels and 2v2) */}
              {selectable && (game.gameType === 'ranked_duel' || game.gameType === '2v2') && (
                <div
                  onClick={(e) => e.stopPropagation()}
                  style={{ display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '8px' }}
                >
                  <input
                    type="checkbox"
                    checked={selectedGameIds.includes(game.gameId)}
                    onChange={(e) => { e.stopPropagation(); if (onToggleGame) onToggleGame(game); }}
                    style={{ cursor: 'pointer', width: '16px', height: '16px' }}
                  />
                  <span style={{ fontSize: '0.8rem', color: selectedGameIds.includes(game.gameId) ? '#d29922' : '#8b949e' }}>
                    {selectedGameIds.includes(game.gameId) ? '🚩 Marked as ban evidence' : 'Mark as suspicious evidence'}
                  </span>
                </div>
              )}

              <div className={styles.gameHeader}>
                <div className={styles.gameType}>
                  <span
                    className={styles.gameTypeIcon}
                    style={{ color: gameTypeInfo.color }}
                  >
                    {gameTypeInfo.icon}
                  </span>
                  <span className={styles.gameTypeLabel}>{gameTypeInfo.labelKey ? text(gameTypeInfo.labelKey) : game.gameType}</span>
                </div>
                <div className={styles.gameDate}>
                  {formatDate(game.endedAt)}
                </div>
              </div>

              {isTeamGame ? (
                /* Team cards: people column (result → teammates → opponents)
                   beside a numbers column (points → xp → duration), never
                   interleaved. One roster entry per line. */
                <div className={styles.gameStatsTeam}>
                  <div className={styles.teamStatsCol}>
                    {game.userStats?.team && (
                      <div className={styles.statItem}>
                        <span className={styles.statLabel}>{text('result')}</span>
                        <span className={styles.statValue} style={{
                          color: game.result?.winningTeam == null ? '#9E9E9E'
                            : game.result.winningTeam === game.userStats.team ? '#4CAF50' : '#F44336'
                        }}>
                          {game.result?.winningTeam == null ? text('draw')
                            : game.result.winningTeam === game.userStats.team ? text('victory') : text('defeat')}
                        </span>
                      </div>
                    )}
                    {game.teammates?.length > 0 && (
                      <div className={styles.statItem}>
                        <span className={styles.statLabel}>
                          {game.teammates.length > 1 ? text('teammates') : text('teammate')}
                        </span>
                        <span className={styles.statValue} style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: '4px', fontSize: '0.85rem' }}>
                          {renderRoster(game.teammates)}
                        </span>
                      </div>
                    )}
                    {game.opponents?.length > 0 && (
                      <div className={styles.statItem}>
                        <span className={styles.statLabel}>{text('opponents')}</span>
                        <span className={styles.statValue} style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: '4px', fontSize: '0.85rem' }}>
                          {renderRoster(game.opponents)}
                        </span>
                      </div>
                    )}
                  </div>
                  <div className={styles.teamStatsCol}>
                    <div className={styles.statItem}>
                      <span className={styles.statLabel}>{text('points')}</span>
                      <span className={styles.statValue}>
                        {game.userStats.totalPoints.toLocaleString()}
                        <span className={styles.statPercentage}>
                          / {game.result.maxPossiblePoints.toLocaleString()}
                        </span>
                      </span>
                    </div>
                    {typeof game.userStats?.elo?.change === 'number' && (
                      <div className={styles.statItem}>
                        <span className={styles.statLabel}>{text('elo')}</span>
                        <span className={styles.statValue} style={{ color: game.userStats.elo.change >= 0 ? '#4CAF50' : '#F44336' }}>
                          {game.userStats.elo.change > 0 ? '+' : ''}{game.userStats.elo.change}
                        </span>
                      </div>
                    )}
                    {game.userStats.totalXp > 0 && (
                      <div className={styles.statItem}>
                        <span className={styles.statLabel}>XP</span>
                        <span className={styles.statValue}>{game.userStats.totalXp}</span>
                      </div>
                    )}
                    <div className={styles.statItem}>
                      <span className={styles.statLabel}>{text('duration')}</span>
                      <span className={styles.statValue}>
                        {formatTime(game.totalDuration)}
                      </span>
                    </div>
                  </div>
                </div>
              ) : (
              <div className={styles.gameStats}>
                {race ? race.stats.map(([label, value]) => (
                  <div className={styles.statItem} key={label}>
                    <span className={styles.statLabel}>{label}</span>
                    <span className={styles.statValue}>{value}</span>
                  </div>
                )) : game.gameType === 'ranked_duel' ? (
                  <>
                    <div className={styles.statItem}>
                      <span className={styles.statLabel}>{text('result')}</span>
                      <span className={styles.statValue} style={{
                        color: (game.userStats?.finalRank === 1 || game.userPlayer?.finalRank === 1) ? '#4CAF50' : '#F44336'
                      }}>
                        {(game.userStats?.finalRank === 1 || game.userPlayer?.finalRank === 1) ? text('victory') : text('defeat')}
                      </span>
                    </div>
                    <div className={styles.statItem}>
                      <span className={styles.statLabel}>{text('elo')}</span>
                      <span className={styles.statValue} style={{
                        color: (game.userStats?.elo?.change >= 0 || game.userPlayer?.elo?.change >= 0) ? '#4CAF50' : '#F44336'
                      }}>
                        {((game.userStats?.elo?.change || game.userPlayer?.elo?.change) > 0) ? '+' : ''}{(game.userStats?.elo?.change || game.userPlayer?.elo?.change) ?? 0}
                      </span>
                    </div>
                    <div className={styles.statItem}>
                      <span className={styles.statLabel}>{text('opponent')}</span>
                      <span className={styles.statValue} style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                        {game.opponent?.username ? (
                          <>
                            {game.opponent.accountId ? (
                              <Link
                                href={`/user?u=${encodeURIComponent(game.opponent.username)}`}
                                onClick={(e) => e.stopPropagation()}
                                target="_blank"
                                style={{ color: 'cyan', textDecoration: 'underline', cursor: 'pointer' }}
                              >
                                <HistoryName name={game.opponent.username} glow={game.opponent.nameGlow} />
                              </Link>
                            ) : (
                              // Account-less opponent (bot/guest): no profile page to link
                              <span><HistoryName name={game.opponent.username} glow={game.opponent.nameGlow} /></span>
                            )}
                            {game.opponent.countryCode && <CountryFlag countryCode={game.opponent.countryCode} style={{ fontSize: '0.9em' }} />}
                          </>
                        ) : (
                          text('unknown')
                        )}
                      </span>
                    </div>
                    <div className={styles.statItem}>
                      <span className={styles.statLabel}>{text('duration')}</span>
                      <span className={styles.statValue}>
                        {formatTime(game.totalDuration)}
                      </span>
                    </div>
                  </>
                ) : (
                  <>
                    <div className={styles.statItem}>
                      <span className={styles.statLabel}>{text('points')}</span>
                      <span className={styles.statValue}>
                        {game.userStats.totalPoints.toLocaleString()}
                        <span className={styles.statPercentage}>
                          / {game.result.maxPossiblePoints.toLocaleString()}
                        </span>
                      </span>
                    </div>
                  </>
                )}

                {game.userStats.totalXp > 0 && (
                  <div className={styles.statItem}>
                    <span className={styles.statLabel}>XP</span>
                    <span className={styles.statValue}>{game.userStats.totalXp}</span>
                  </div>
                )}

                {!race && game.gameType !== 'ranked_duel' && (
                  <div className={styles.statItem}>
                    <span className={styles.statLabel}>{text('duration')}</span>
                    <span className={styles.statValue}>
                      {formatTime(game.totalDuration)}
                    </span>
                  </div>
                )}
              </div>
              )}

              <div className={styles.gameDetails}>
                {race ? race.details.map(([label, value]) => (
                  <div className={styles.detailItem} key={label}>
                    <span className={styles.detailLabel}>{label}</span>
                    <span className={styles.detailValue}>{value}</span>
                  </div>
                )) : <>
                <div className={styles.detailItem}>
                  <span className={styles.detailLabel}>{text(quizOf(game.settings.mode) ? 'gameMode' : 'map')}</span>
                  <span className={styles.detailValue}>
                    {getLocationDisplay(game.settings.location, game.settings)}
                  </span>
                </div>

                <div className={styles.detailItem}>
                  <span className={styles.detailLabel}>{text('rounds')}</span>
                  <span className={styles.detailValue}>{game.roundsPlayed}</span>
                </div>

                {game.multiplayer && (
                  <div className={styles.detailItem}>
                    <span className={styles.detailLabel}>{text('players')}</span>
                    <span className={styles.detailValue}>{game.multiplayer.playerCount}</span>
                  </div>
                )}

                </>}
              </div>

              {canOpen && <div className={styles.gameArrow}>→</div>}
            </div>
          );
        })}
      </div>

      {pagination.totalPages > 1 && (
        <div className={styles.pagination}>
          <button
            className={`${styles.paginationBtn} desktop`}
            disabled={currentPage === 1}
            onClick={() => setCurrentPage(1)}
          >
            ⏮ First
          </button>

          <button
            className={styles.paginationBtn}
            disabled={!pagination.hasPrevPage}
            onClick={() => setCurrentPage(currentPage - 1)}
          >
            ← {text('previous')}
          </button>

          <span className={styles.paginationInfo}>
            {text('pageOf', {
              current: pagination.currentPage,
              total: pagination.totalPages
            })}
          </span>

          <button
            className={styles.paginationBtn}
            disabled={!pagination.hasNextPage}
            onClick={() => setCurrentPage(currentPage + 1)}
          >
            {text('next')} →
          </button>

          <button
            className={`${styles.paginationBtn} desktop`}
            disabled={currentPage === pagination.totalPages}
            onClick={() => setCurrentPage(pagination.totalPages)}
          >
            Last ⏭
          </button>
        </div>
      )}
    </>
  );
}
