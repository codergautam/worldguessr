import { useState, useEffect, useRef } from 'react';
import {
  View,
  type ViewInstance,
  Text,
  TextInput,
  Keyboard,
  Modal,
  ScrollView,
  useWindowDimensions,
  ActivityIndicator,
  StyleSheet,
} from 'react-native';
import { Pressable } from '../ui/SfxPressable';
import { useRouter } from 'expo-router';
import Ionicons from '@expo/vector-icons/Ionicons';
import { api } from '../../services/api';
import { GlassCard, formatTimeAgo, formatTime, sharedStyles } from './shared';
import { getCurrentLanguage, t } from '../../shared';
import { nameFromCode } from '../../shared/data/countryHelpers';
import { GAME_TYPES, historyFilters, historyType, canOpenHistory, raceHistory, type RaceResult } from '@shared/modes/history';
import { MODE_LABEL_KEYS, quizOf } from '@shared/modes/client';

interface GameHistoryTabProps {
  secret: string;
  onNavigateToUser?: (username: string) => void;
}

interface Game {
  gameId: string;
  gameType: string;
  settings: {
    location: string;
    countryGuesser?: boolean;
    countryGuessrSubMode?: 'country' | 'continent' | null;
    /** Intra-party team mode (never set for matchmade 2v2 — gameType '2v2'). */
    teamGame?: boolean;
    /** Quiz mode id (shared/modes/catalog.js); 'classic' for Street View games. */
    mode?: string;
    region?: string | null;
    rounds: number;
  };
  endedAt: string;
  userStats: {
    race?: RaceResult;
    totalPoints: number;
    totalXp: number;
    finalRank?: number;
    elo?: { change: number | null };
    /** Team assignment in team modes ('a' | 'b'); null on solo modes. */
    team?: 'a' | 'b' | null;
  };
  opponent?: { username: string; countryCode?: string; accountId?: string | null };
  /** Team games only (2v2 / party team mode): user's teammates + opposing team. */
  teammates?: Array<{ username: string; accountId?: string | null; countryCode?: string | null }> | null;
  opponents?: Array<{ username: string; accountId?: string | null; countryCode?: string | null }> | null;
  roundsPlayed: number;
  totalDuration: number;
  result: {
    maxPossiblePoints: number;
    /** Team modes: 'a' | 'b', null on draws/solo games. */
    winningTeam?: 'a' | 'b' | null;
  };
  multiplayer?: { playerCount: number };
}

interface Pagination {
  currentPage: number;
  totalPages: number;
  totalGames: number;
  hasNextPage: boolean;
  hasPrevPage: boolean;
}

export default function GameHistoryTab(props: GameHistoryTabProps) {
  const [gameType, setGameType] = useState('');
  const [counts, setCounts] = useState<Record<string, number> | null>(null);
  const filters = historyFilters(counts || {});
  const totalGames = filters.find(filter => filter.value === gameType)?.count;
  const button = useRef<ViewInstance>(null);
  const [anchor, setAnchor] = useState<{ right: number; top: number } | null>(null);
  const { width, height } = useWindowDimensions();
  const [search, setSearch] = useState('');
  const [player, setPlayer] = useState('');

  useEffect(() => {
    const timer = setTimeout(() => setPlayer(search.trim()), search.trim() ? 300 : 0);
    return () => clearTimeout(timer);
  }, [search]);

  return (
    <View style={{ gap: 12 }}>
      <View style={styles.historyHeader}>
        <Text accessibilityRole="header" style={styles.historyTitle}>{t('gameHistory')}</Text>
        {counts && <Text style={styles.historyCount}>{t('totalGames', { count: totalGames })}</Text>}
      </View>
      <View style={styles.controls}>
        <View style={[styles.control, { flex: 1 }]}>
          {width > 400 && <Ionicons name="search" size={18} color="#b9d6c8" />}
          <TextInput
            style={[styles.playerSearch, width <= 400 && { fontSize: 14 }]}
            accessibilityLabel={t('historySearchOpponent')}
            placeholder={t('historySearchOpponent')}
            placeholderTextColor="rgba(255,255,255,0.7)"
            value={search}
            onChangeText={setSearch}
            maxLength={64}
            autoCapitalize="none"
            autoCorrect={false}
            clearButtonMode="while-editing"
            returnKeyType="search"
          />
        </View>
        <Pressable
          ref={button}
          accessibilityRole="button"
          accessibilityLabel={t('gameType') + ', ' + t(GAME_TYPES[gameType]?.labelKey || 'historyAllGames')}
          accessibilityState={{ expanded: !!anchor }}
          style={[styles.control, { maxWidth: '52%' }, gameType ? styles.selected : null]}
          onPress={() => {
            Keyboard.dismiss();
            button.current?.measureInWindow((x, y, w, h) => {
              setAnchor({ right: width - x - w, top: y + h + 6 });
            });
          }}
        >
          {width > 360 && <Ionicons name="options-outline" size={18} color="#a7efca" />}
          <Text style={styles.filterText} numberOfLines={1}>{t(GAME_TYPES[gameType]?.labelKey || 'historyAllGames')}</Text>
          <Ionicons name="chevron-down" size={14} color="#fff" />
        </Pressable>
      </View>
      {anchor && (
        <Modal transparent visible animationType="fade" onRequestClose={() => setAnchor(null)}>
          <Pressable style={StyleSheet.absoluteFill} onPress={() => setAnchor(null)} sfx="none" />
          <View style={[styles.menu, { right: anchor.right, top: Math.min(anchor.top, Math.max(32, height - 370)), maxHeight: height - 80 }]}>
            <ScrollView>
              {filters.map(({ value, labelKey, count }) => (
                <Pressable
                  key={value}
                  accessibilityRole="button"
                  accessibilityState={{ selected: gameType === value }}
                  style={[styles.option, gameType === value && styles.selected]}
                  onPress={() => { setGameType(value); setAnchor(null); }}
                >
                  <Text style={styles.filterText}>{t(labelKey)}</Text>
                  <Text style={styles.count}>{count.toLocaleString()}</Text>
                </Pressable>
              ))}
            </ScrollView>
          </View>
        </Modal>
      )}
      <HistoryResults key={gameType + ':' + player} {...props} player={player} gameType={gameType} onCounts={setCounts} />
    </View>
  );
}

function HistoryResults({ secret, onNavigateToUser, player, gameType, onCounts }: GameHistoryTabProps & {
  player: string;
  gameType: string;
  onCounts: (counts: Record<string, number>) => void;
}) {
  const router = useRouter();
  const [games, setGames] = useState<Game[]>([]);
  const [loading, setLoading] = useState(true);
  const [page, setPage] = useState(1);
  const [pagination, setPagination] = useState<Pagination>({
    currentPage: 1,
    totalPages: 1,
    totalGames: 0,
    hasNextPage: false,
    hasPrevPage: false,
  });

  useEffect(() => {
    let active = true;
    setLoading(true);
    api.gameHistory(secret, page, 10, player, gameType).then(data => {
      if (!active) return;
      setGames(data.games || []);
      setPagination(data.pagination);
      onCounts(data.typeCounts || {});
    }).catch(error => {
      if (!active) return;
      console.error('Error fetching game history:', error);
      setGames([]);
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, [page, secret, player, gameType, onCounts]);

  const getGameType = (gameType: string) =>
    GAME_TYPES[gameType] || { labelKey: null, icon: '🎮', color: '#757575' };

  // Roster names for team games: pressable profile link for account-bearing
  // players, plain text for bots/guests (same convention as the ranked
  // opponent cell).
  const renderRoster = (roster: NonNullable<Game['teammates']>) => (
    // One roster entry per line (web gameHistory.js parity)
    <View style={{ flexDirection: 'column', alignItems: 'flex-start', gap: 2 }}>
      {roster.map((p, i) => (
        <View key={i} style={{ flexDirection: 'row', alignItems: 'center' }}>
          {p.accountId ? (
            <Pressable onPress={() => onNavigateToUser?.(p.username)}>
              <Text style={[styles.gameStatValue, { color: '#4dabf7', fontSize: 12 }]}>
                {p.username}
              </Text>
            </Pressable>
          ) : (
            <Text style={[styles.gameStatValue, { fontSize: 12 }]}>{p.username}</Text>
          )}
        </View>
      ))}
    </View>
  );

  const getLocationDisplay = (settings: Game['settings']) => {
    if (settings.mode && quizOf(settings.mode)) return t(MODE_LABEL_KEYS[settings.mode]);
    if (settings.countryGuesser) {
      return t(settings.countryGuessrSubMode === 'continent'
        ? 'continentGuesser'
        : 'countryGuesser');
    }

    const location = settings.location;
    if (location === 'all') return t('worldwide');
    if (location && location.length === 2 && location === location.toUpperCase()) return location;
    return location || t('unknown');
  };

  if (loading) {
    return (
      <GlassCard>
        <View style={{ alignItems: 'center', gap: 16, paddingVertical: 40 }}>
          <ActivityIndicator size="large" color="#4CAF50" />
          <Text style={{ color: 'rgba(255,255,255,0.7)', fontSize: 14, fontFamily: 'Lexend' }}>
            {t('loadingGameHistory')}
          </Text>
        </View>
      </GlassCard>
    );
  }

  if (games.length === 0 && (player || gameType)) {
    return (
      <GlassCard>
        <Text style={{ color: '#fff', fontFamily: 'Lexend', textAlign: 'center' }}>
          {t('noResultsFound')}
        </Text>
      </GlassCard>
    );
  }

  if (games.length === 0) {
    return (
      <GlassCard>
        <View style={{ alignItems: 'center', paddingVertical: 40, gap: 12 }}>
          <Text style={{ fontSize: 48 }}>🎮</Text>
          <Text style={{ color: '#fff', fontSize: 18, fontFamily: 'Lexend-SemiBold' }}>
            {t('noGamesPlayed')}
          </Text>
          <Text style={{ color: 'rgba(255,255,255,0.6)', fontSize: 14, fontFamily: 'Lexend' }}>
            {t('startPlayingToSeeHistory')}
          </Text>
        </View>
      </GlassCard>
    );
  }

  return (
    <View style={{ gap: 12 }}>

      {/* Game Cards */}
      {games.map((game) => {
        const typeInfo = getGameType(historyType(game));
        const isRankedDuel = game.gameType === 'ranked_duel';
        // Team games — BOTH kinds: party team mode (settings.teamGame) and
        // matchmade 2v2 (gameType '2v2', which never sets the party-only flag).
        const isTeamGame = !!(game.settings?.teamGame || game.gameType === '2v2');
        const isVictory = game.userStats?.finalRank === 1;
        const canOpen = canOpenHistory(game);
        const race = raceHistory(game, t, code => nameFromCode(code, getCurrentLanguage()));

        return (
          <Pressable
            key={game.gameId}
            disabled={!canOpen}
            onPress={() => router.push({
              pathname: '/game/results',
              params: { gameId: game.gameId, fromHistory: 'true' },
            })}
            style={({ pressed }) => [pressed && { opacity: 0.85 }]}
          >
          <GlassCard style={{ padding: 14 }}>
            {/* Header row: type + date */}
            <View style={styles.gameHeader}>
              <View style={styles.gameTypeRow}>
                <Text style={{ fontSize: 18 }}>{typeInfo.icon}</Text>
                <Text style={[styles.gameTypeLabel, { color: typeInfo.color }]}>
                  {typeInfo.labelKey ? t(typeInfo.labelKey) : game.gameType}
                </Text>
              </View>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <Text style={styles.gameDate}>{formatTimeAgo(game.endedAt)}</Text>
                {canOpen && <Ionicons name="chevron-forward" size={14} color="rgba(255,255,255,0.4)" />}
              </View>
            </View>

            {/* Stats. Team cards get a dedicated split: people column
                (result → teammates → opponents) beside a numbers column
                (points → xp → duration), never interleaved. W/L/D from
                winningTeam vs MY team; roster names come from the
                teammates/opponents arrays (singular `opponent` stays
                ranked_duel-only — web gameHistory.js parity). */}
            {isTeamGame ? (
              <View style={styles.teamStatsSplit}>
                <View style={styles.teamStatsCol}>
                  {game.userStats?.team && (
                    <View style={[styles.gameStat, styles.teamStatTile]}>
                      <Text style={styles.gameStatLabel}>{t('result')}</Text>
                      <Text
                        style={[
                          styles.gameStatValue,
                          {
                            color:
                              game.result?.winningTeam == null
                                ? '#9E9E9E'
                                : game.result.winningTeam === game.userStats.team
                                  ? '#4CAF50'
                                  : '#F44336',
                          },
                        ]}
                      >
                        {game.result?.winningTeam == null
                          ? t('draw')
                          : game.result.winningTeam === game.userStats.team
                            ? t('victory')
                            : t('defeat')}
                      </Text>
                    </View>
                  )}
                  {(game.teammates?.length ?? 0) > 0 && (
                    <View style={[styles.gameStat, styles.teamStatTile]}>
                      <Text style={styles.gameStatLabel}>
                        {t(game.teammates!.length > 1 ? 'teammates' : 'teammate')}
                      </Text>
                      {renderRoster(game.teammates!)}
                    </View>
                  )}
                  {(game.opponents?.length ?? 0) > 0 && (
                    <View style={[styles.gameStat, styles.teamStatTile]}>
                      <Text style={styles.gameStatLabel}>{t('opponents')}</Text>
                      {renderRoster(game.opponents!)}
                    </View>
                  )}
                </View>
                <View style={styles.teamStatsCol}>
                  <View style={[styles.gameStat, styles.teamStatTile]}>
                    <Text style={styles.gameStatLabel}>{t('points')}</Text>
                    <Text style={styles.gameStatValue}>
                      {game.userStats.totalPoints.toLocaleString()}
                      <Text style={{ color: 'rgba(255,255,255,0.4)', fontSize: 12 }}>
                        {' '}/ {game.result.maxPossiblePoints.toLocaleString()}
                      </Text>
                    </Text>
                  </View>
                  {typeof game.userStats?.elo?.change === 'number' && (
                    <View style={[styles.gameStat, styles.teamStatTile]}>
                      <Text style={styles.gameStatLabel}>{t('elo')}</Text>
                      <Text style={[styles.gameStatValue, {
                        color: game.userStats.elo.change >= 0 ? '#4CAF50' : '#F44336'
                      }]}>
                        {game.userStats.elo.change > 0 ? '+' : ''}{game.userStats.elo.change}
                      </Text>
                    </View>
                  )}
                  {game.userStats.totalXp > 0 && (
                    <View style={[styles.gameStat, styles.teamStatTile]}>
                      <Text style={styles.gameStatLabel}>{t('xp')}</Text>
                      <Text style={styles.gameStatValue}>{game.userStats.totalXp}</Text>
                    </View>
                  )}
                  <View style={[styles.gameStat, styles.teamStatTile]}>
                    <Text style={styles.gameStatLabel}>{t('duration')}</Text>
                    <Text style={styles.gameStatValue}>{formatTime(game.totalDuration * 1000)}</Text>
                  </View>
                </View>
              </View>
            ) : (
            <View style={styles.gameStatsRow}>
              {race ? race.stats.map(([label, value]) => (
                <View key={label} style={styles.gameStat}>
                  <Text style={styles.gameStatLabel}>{label}</Text>
                  <Text style={styles.gameStatValue}>{value}</Text>
                </View>
              )) : isRankedDuel ? (
                <>
                  <View style={styles.gameStat}>
                    <Text style={styles.gameStatLabel}>{t('result')}</Text>
                    <Text style={[styles.gameStatValue, { color: isVictory ? '#4CAF50' : '#F44336' }]}>
                      {t(isVictory ? 'victory' : 'defeat')}
                    </Text>
                  </View>
                  <View style={styles.gameStat}>
                    <Text style={styles.gameStatLabel}>{t('elo')}</Text>
                    <Text style={[styles.gameStatValue, {
                      color: (game.userStats?.elo?.change ?? 0) >= 0 ? '#4CAF50' : '#F44336'
                    }]}>
                      {(game.userStats?.elo?.change ?? 0) > 0 ? '+' : ''}{game.userStats?.elo?.change ?? 0}
                    </Text>
                  </View>
                  {game.opponent?.username && (
                    <View style={styles.gameStat}>
                      <Text style={styles.gameStatLabel}>{t('opponent')}</Text>
                      {game.opponent.accountId ? (
                        <Pressable onPress={() => onNavigateToUser?.(game.opponent!.username)}>
                          <Text style={[styles.gameStatValue, { color: '#4dabf7', fontSize: 13 }]}>
                            {game.opponent.username}
                          </Text>
                        </Pressable>
                      ) : (
                        // Account-less opponent (bot/guest): no profile to open (web parity)
                        <Text style={[styles.gameStatValue, { fontSize: 13 }]}>
                          {game.opponent.username}
                        </Text>
                      )}
                    </View>
                  )}
                  <View style={styles.gameStat}>
                    <Text style={styles.gameStatLabel}>{t('duration')}</Text>
                    <Text style={styles.gameStatValue}>{formatTime(game.totalDuration * 1000)}</Text>
                  </View>
                </>
              ) : (
                <View style={styles.gameStat}>
                  <Text style={styles.gameStatLabel}>{t('points')}</Text>
                  <Text style={styles.gameStatValue}>
                    {game.userStats.totalPoints.toLocaleString()}
                    <Text style={{ color: 'rgba(255,255,255,0.4)', fontSize: 12 }}>
                      {' '}/ {game.result.maxPossiblePoints.toLocaleString()}
                    </Text>
                  </Text>
                </View>
              )}

              {game.userStats.totalXp > 0 && (
                <View style={styles.gameStat}>
                  <Text style={styles.gameStatLabel}>{t('xp')}</Text>
                  <Text style={styles.gameStatValue}>{game.userStats.totalXp}</Text>
                </View>
              )}

              {!race && !isRankedDuel && (
                <View style={styles.gameStat}>
                  <Text style={styles.gameStatLabel}>{t('duration')}</Text>
                  <Text style={styles.gameStatValue}>{formatTime(game.totalDuration * 1000)}</Text>
                </View>
              )}
            </View>
            )}

            {/* Details row */}
            <View style={styles.gameDetailsRow}>
              {race ? (
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12, flex: 1 }}>
                  {race.details.map(([label, value]) => (
                    <View key={label} style={{ gap: 2 }}>
                      <Text style={styles.gameDetailLabel}>{label}</Text>
                      <Text style={styles.gameDetailValue}>{value}</Text>
                    </View>
                  ))}
                </View>
              ) : <>
              <View style={{ flexDirection: 'row', gap: 16, flex: 1 }}>
                <View style={styles.gameDetail}>
                  <Text style={styles.gameDetailLabel}>{t(quizOf(game.settings.mode) ? 'gameMode' : 'map')}</Text>
                  <Text style={styles.gameDetailValue}>{getLocationDisplay(game.settings)}</Text>
                </View>
                <View style={styles.gameDetail}>
                  <Text style={styles.gameDetailLabel}>{t('rounds')}</Text>
                  <Text style={styles.gameDetailValue}>{game.roundsPlayed}</Text>
                </View>
                {game.multiplayer && (
                  <View style={styles.gameDetail}>
                    <Text style={styles.gameDetailLabel}>{t('players')}</Text>
                    <Text style={styles.gameDetailValue}>{game.multiplayer.playerCount}</Text>
                  </View>
                )}
              </View>
              <Ionicons name="chevron-forward" size={16} color="rgba(255,255,255,0.3)" />
              </>}
            </View>
          </GlassCard>
          </Pressable>
        );
      })}

      {/* Pagination */}
      {pagination.totalPages > 1 && (
        <View style={styles.paginationRow}>
          <Pressable
            style={[styles.pageButton, !pagination.hasPrevPage && styles.pageButtonDisabled]}
            onPress={() => setPage(page - 1)}
            disabled={!pagination.hasPrevPage}
          >
            <Text style={[styles.pageButtonText, !pagination.hasPrevPage && { opacity: 0.4 }]}>
              ← {t('previous')}
            </Text>
          </Pressable>

          <Text style={styles.pageInfo}>
            {pagination.currentPage} / {pagination.totalPages}
          </Text>

          <Pressable
            style={[styles.pageButton, !pagination.hasNextPage && styles.pageButtonDisabled]}
            onPress={() => setPage(page + 1)}
            disabled={!pagination.hasNextPage}
          >
            <Text style={[styles.pageButtonText, !pagination.hasNextPage && { opacity: 0.4 }]}>
              {t('next')} →
            </Text>
          </Pressable>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  historyHeader: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 6,
    paddingBottom: 10,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(255,255,255,0.15)',
  },
  historyTitle: { fontFamily: 'Lexend-SemiBold', fontSize: 20, color: '#fff' },
  historyCount: { fontFamily: 'Lexend', fontSize: 13, color: 'rgba(255,255,255,0.7)' },
  controls: { flexDirection: 'row', gap: 8 },
  control: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    minHeight: 46,
    paddingHorizontal: 12,
    backgroundColor: 'rgba(0, 0, 0, 0.24)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.2)',
    borderRadius: 14,
  },
  playerSearch: { flex: 1, height: 44, padding: 0, color: '#fff', fontSize: 16, fontFamily: 'Lexend' },
  filterText: { flexShrink: 1, color: '#fff', fontSize: 14, fontFamily: 'Lexend-Medium' },
  selected: { backgroundColor: 'rgba(78,208,145,0.22)', borderColor: '#83e9b6' },
  menu: {
    position: 'absolute',
    width: 252,
    maxWidth: '90%',
    padding: 6,
    borderRadius: 16,
    backgroundColor: '#123b30',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.2)',
  },
  option: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 10, minHeight: 44, paddingHorizontal: 12, borderRadius: 10 },
  count: { color: '#a7efca', fontFamily: 'Lexend-Medium', fontSize: 14, fontVariant: ['tabular-nums'] },
  gameHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
  },
  gameTypeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  gameTypeLabel: {
    fontSize: 14,
    fontFamily: 'Lexend-SemiBold',
  },
  gameDate: {
    color: 'rgba(255,255,255,0.5)',
    fontSize: 12,
    fontFamily: 'Lexend',
  },
  gameStatsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 12,
    marginBottom: 12,
  },
  // Team cards: people column (result/teammates/opponents) | numbers column
  // (points/xp/duration)
  teamStatsSplit: {
    flexDirection: 'row',
    gap: 12,
    marginBottom: 12,
  },
  teamStatsCol: {
    flex: 1,
    gap: 12,
  },
  // Neutralizes gameStat's row-flow sizing when the tile sits in a column
  teamStatTile: {
    flexGrow: 0,
    flexBasis: 'auto',
  },
  gameStat: {
    flexGrow: 1,
    // Yoga can reuse a percentage basis from landscape after rotation.
    flexBasis: 120,
    backgroundColor: 'rgba(255,255,255,0.05)',
    borderRadius: 10,
    padding: 10,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.08)',
  },
  gameStatLabel: {
    fontSize: 10,
    color: '#b0b0b0',
    textTransform: 'uppercase',
    fontFamily: 'Lexend-Medium',
    marginBottom: 4,
  },
  gameStatValue: {
    fontSize: 15,
    color: '#fff',
    fontFamily: 'Lexend-SemiBold',
  },
  gameDetailsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    borderTopWidth: 1,
    borderTopColor: 'rgba(255,255,255,0.08)',
    paddingTop: 10,
  },
  gameDetail: {
    flexDirection: 'row',
    gap: 4,
    alignItems: 'center',
  },
  gameDetailLabel: {
    fontSize: 11,
    color: 'rgba(255,255,255,0.5)',
    fontFamily: 'Lexend',
  },
  gameDetailValue: {
    fontSize: 11,
    color: 'rgba(255,255,255,0.8)',
    fontFamily: 'Lexend-Medium',
  },
  paginationRow: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    gap: 16,
    paddingVertical: 8,
  },
  pageButton: {
    paddingVertical: 10,
    paddingHorizontal: 20,
    backgroundColor: 'rgba(255,255,255,0.1)',
    borderRadius: 20,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.2)',
  },
  pageButtonDisabled: {
    opacity: 0.5,
  },
  pageButtonText: {
    color: '#fff',
    fontSize: 13,
    fontFamily: 'Lexend-Medium',
  },
  pageInfo: {
    color: 'rgba(255,255,255,0.7)',
    fontSize: 14,
    fontFamily: 'Lexend',
  },
});
