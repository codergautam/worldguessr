import { QUIZ_TEST_ROUNDS } from '../dev/quizDevShort.js';
import { effectiveTimePerRound, NO_TIMER_SECONDS, usesPanorama } from './catalog.js';
import { defaultRegion, islandOption, isRegionOf, playChoice, quizOf } from './client.js';
import { poolSize, raceRounds } from './rounds.js';

// A quiz can use a race in parties while keeping points for solo games.
export function partyQuizOf(id) {
  const spec = quizOf(id);
  return spec?.partyRace ? { ...spec, race: true } : spec;
}

export function partyStartStatus(players, teamGame) {
  const connected = players.filter(player => !player.disconnected);
  return {
    enoughPlayers: connected.length >= 2,
    teamBlocked: teamGame && (!connected.some(p => p.team === 'a') || !connected.some(p => p.team === 'b')),
  };
}

// A team update advances the accepted board revision. Guest access is
// broadcast separately at the same revision, so check both values too.
export function partyExtrasApplied(room, acceptedRevision, { team, allowGuests }) {
  if (acceptedRevision == null || room.configRevision == null || room.configRevision < acceptedRevision) return false;
  if (allowGuests !== undefined && room.allowGuests !== allowGuests) return false;
  if (!team || !usesPanorama(room.mode)) return true;
  return room.configRevision > acceptedRevision && room.teamGame === team.enabled
    && room.teamScoring === team.scoring && room.allowTeamPick === team.allowTeamPick;
}

// Once the server shortens an untimed round, the kit shows its countdown.
export function canEndQuizRound(game, serverNow) {
  const spec = partyQuizOf(game.mode);
  return !!spec && !spec.race && game.host && !game.public && game.state === 'guess'
    && game.timePerRound === NO_TIMER_SECONDS * 1000 && game.nextEvtTime > serverNow + 120_000;
}

// Mixed boards (e.g. Canadian provinces and territories) use "regions".
// A race's closing countdown: once half the players still racing have
// finished (ws/partyRace.js), the rest have this long.
export const RACE_CLOSING_MS = 60_000;

const boardUnits = { US: 'States', DE: 'GermanStates', NL: 'Provinces' };

export function partyQuizLabels(t, mode, region) {
  const spec = quizOf(mode);
  const unit = spec.pool === 'board' ? boardUnits[region] ?? 'Regions'
    : spec.target === 'country' ? 'Countries' : 'Capitals';
  const key = `quizParty${unit}`;
  return {
    label: t(mode === 'capitals' ? 'rounds' : key),
    summary: count => t(`${key}Count`, { count }),
    option: (count, eligible) => count === eligible ? t(`${key}All`, { count }) : count,
  };
}

// The client and server use the same preferences. Convert seconds to ms once.
function lengthPresets(spec) {
  if (!spec.race) return [5, 10, 20];
  return spec.pool === 'board' ? [] : [10, 25, 50, 100];
}

export function partyLengths(spec, eligible) {
  if (!Number.isSafeInteger(eligible) || eligible < 1) return [];
  if (QUIZ_TEST_ROUNDS) return [{ count: Math.min(QUIZ_TEST_ROUNDS, eligible), choice: 'default' }];
  const presets = lengthPresets(spec);
  const limit = spec.race ? eligible : Math.min(eligible, 20);
  const counts = [...presets.filter(n => n < limit), limit];
  // 'all' is the board's longest option: every target in a race, or a
  // Capitals pool shorter than 20.
  return counts.map(count => ({
    count,
    choice: (spec.race && count === eligible) || !presets.includes(count) ? 'all' : count,
  }));
}

// Only the World board filters out small nations. Keep the options count
// and the server's shuffled board on the same set of countries.
export function partyCountryRounds({ mode, region, islands }, rng) {
  return raceRounds({ mode, region, micro: region !== 'all' || islands, rng });
}

export function resolveQuizOptions(saved, patch) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) return { error: 'badPatch' };
  const { mode } = patch;
  const spec = typeof mode === 'string' && partyQuizOf(mode);
  if (!spec?.enabled) return { error: 'badMode' };
  if (saved && saved.mode !== mode) return { error: 'wrongPreference' };
  const { region = saved?.region ?? defaultRegion(mode) } = patch;
  if (!isRegionOf(mode, region)) return { error: 'badRegion' };

  const worldIslands = islandOption(mode, region) && patch.islands !== undefined
    ? patch.islands : saved?.worldIslands ?? false;
  if (typeof worldIslands !== 'boolean') return { error: 'badIslands' };
  const { islands } = playChoice(mode, region, worldIslands);
  if (patch.islands !== undefined && patch.islands !== islands) return { error: 'badIslands' };

  const eligible = spec.race && spec.pool !== 'board'
    ? partyCountryRounds({ mode, region, islands }, () => 0).length
    : poolSize({ mode, region });
  const lengths = partyLengths(spec, eligible);
  if (!lengths.length) return { error: 'emptyBoard' };

  // With no choice, play the middle option (the shorter one of two middles).
  const initial = lengths[Math.floor((lengths.length - 1) / 2)].count;
  let { lengthChoice = saved?.lengthChoice ?? 'default' } = patch;
  // Older States clients and saved preferences may still request a partial board.
  if (spec.pool === 'board' && [10, 20].includes(lengthChoice)) lengthChoice = 'all';
  if (!spec.race && lengthChoice === eligible && eligible < 20) {
    lengthChoice = lengths.at(-1).choice;
  }
  if (lengthChoice !== 'default' && lengthChoice !== 'all' &&
      !lengthPresets(spec).includes(lengthChoice)) return { error: 'badLength' };
  const target = lengthChoice === 'default' ? initial
    : lengthChoice === 'all' ? lengths.at(-1).count : lengthChoice;
  // Saved choices and older hosts must respect the maximum offered by this board.
  const count = Math.min(target, lengths.at(-1).count);
  const preference = { mode, region, worldIslands, lengthChoice };
  const active = { mode, region, islands, lengthChoice };
  if (spec.race) {
    if (patch.timePerRound !== undefined) return { error: 'timerOnRace' };
    return { preference, lengths, eligible, active: { ...active, raceCount: count } };
  }
  const { timePerRound = saved?.seconds ?? spec.defaultTimePerRound } = patch;
  if (!Number.isInteger(timePerRound) || timePerRound < 10 ||
      (timePerRound > 300 && timePerRound !== NO_TIMER_SECONDS)) return { error: 'badTimer' };
  const seconds = effectiveTimePerRound(mode, timePerRound);
  return {
    preference: { ...preference, seconds }, lengths, eligible,
    active: { ...active, rounds: count, timePerRound: seconds * 1000 },
  };
}

// Keep three familiar starters. Sample the rest without replacement,
// preserving relative order in the kit's full ranked board.
export function buildRaceOrder(board, count, rng = Math.random) {
  if (!Number.isInteger(count) || count < 1 || count > board.length) throw new Error('bad count');
  const codes = board.map(r => r.country);
  if (codes.some(c => typeof c !== 'string' || !c) || new Set(codes).size !== codes.length) {
    throw new Error('invalid board');
  }
  if (count === codes.length) return codes;
  const order = codes.slice(0, Math.min(count, 3));
  for (let i = order.length; i < codes.length && order.length < count; i++) {
    if (rng() < (count - order.length) / (codes.length - i)) order.push(codes[i]);
  }
  return order;
}

// Merge at the socket owner so updates received before the globe mounts survive.
export function applyRaceFrame(gd, frame) {
  if (!gd?.runId || gd.runId !== frame.runId || gd.state === 'waiting') return gd;
  const old = gd.race;
  if (old?.runId === gd.runId && frame.seq < old.seq) return gd;
  if (frame.type === 'raceSnapshot') {
    return { ...gd, race: { ...frame, snapshotVersion: (old?.snapshotVersion ?? 0) + 1 } };
  }
  if (!old || old.runId !== gd.runId) return gd;
  if (frame.type === 'raceFinish') {
    return { ...gd, race: { ...old, standings: frame.standings, seq: frame.seq } };
  }
  if (frame.type !== 'raceProgress' || frame.seq <= old.seq || old.standings) return gd;
  // A delta only contains changed seats. Never infer a lost player's count.
  if (old.needsSync) return gd;
  if (frame.seq !== old.seq + 1) return { ...gd, race: { ...old, needsSync: true } };
  const changes = new Map(frame.changes.map(row => [row.id, row]));
  const progress = { ...old.progress };
  for (const row of changes.values()) progress[row.id] = row.count;
  return { ...gd, race: {
    ...old, seq: frame.seq, deadlineAt: frame.deadlineAt, progress,
    seats: old.seats?.map(seat => changes.has(seat.id) ? { ...seat, ...changes.get(seat.id) } : seat),
  } };
}
