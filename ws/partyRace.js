import { standings } from '../shared/modes/partyRaceStandings.js';
import { RACE_CLOSING_MS } from '../shared/modes/party.js';

export { standings };

export function hasQuorum(starterIds, connectedIds) {
  const connected = new Set(connectedIds);
  return [...new Set(starterIds)].filter(id => connected.has(id)).length >= 2;
}

export function createRace({ runId, order, starterIds, startAt }) {
  const hardDeadlineAt = startAt + Math.max(120_000, order.length * 20_000);
  return {
    runId,
    order: [...order],
    startAt,
    deadlineAt: hardDeadlineAt,
    hardDeadlineAt,
    endedAt: null,
    seats: starterIds.map(id => ({
      id,
      count: 0,
      advancedAt: null,
      elapsedMs: null,
      left: false,
    })),
  };
}

function isOpen(race, now) {
  return race.endedAt === null && now >= race.startAt && now < race.deadlineAt;
}

// Once half the players still racing have finished, the rest get
// RACE_CLOSING_MS; until then deadlineAt stays at the hard limit. `away`:
// unfinished seats whose player is gone past the reconnect grace. They keep
// their seat for a rejoin but do not hold the countdown back.
function closeAtHalf(race, seats, now, away) {
  if (race.deadlineAt !== race.hardDeadlineAt) return race.deadlineAt;
  const racing = seats.filter(row => !row.left && (row.elapsedMs !== null || !away.has(row.id)));
  const finished = racing.filter(row => row.elapsedMs !== null).length;
  return finished > 0 && finished * 2 >= racing.length ? Math.min(race.hardDeadlineAt, now + RACE_CLOSING_MS) : race.deadlineAt;
}

function updateSeat(race, seat, changes, now, away) {
  const seats = race.seats.map(row => row === seat ? { ...row, ...changes } : row);
  const ended = seats.every(row => row.left || row.elapsedMs !== null);
  return { ...race, seats, deadlineAt: closeAtHalf(race, seats, now, away), endedAt: ended ? now : null };
}

export function acceptPick(race, playerId, pick, now, away = new Set()) {
  if (!isOpen(race, now) || pick?.runId !== race.runId) return race;

  const seat = race.seats.find(row => row.id === playerId);
  if (!seat || seat.left || seat.elapsedMs !== null ||
      seat.count !== pick.index || race.order[seat.count] !== pick.choice) return race;

  const count = seat.count + 1;
  const elapsedMs = count === race.order.length ? now - race.startAt : null;
  // Keep the splits off seats: those are broadcast on every progress update.
  // Both clocks are shifted by resumeRace when the server is down.
  const next = updateSeat(race, seat, { count, advancedAt: now, elapsedMs }, now, away);
  const times = [...(race.findMs?.[playerId] ?? [])];
  times[seat.count] = Math.max(0, now - (seat.advancedAt ?? race.startAt));
  return { ...next, findMs: { ...race.findMs, [playerId]: times } };
}

export function depart(race, playerId, now, away = new Set()) {
  if (!isOpen(race, now)) return race;

  const seat = race.seats.find(row => row.id === playerId);
  return seat && !seat.left ? updateSeat(race, seat, { left: true }, now, away) : race;
}

// A seat went away (past the reconnect grace) without a pick or a leave.
export function awayChanged(race, now, away) {
  if (!isOpen(race, now)) return race;
  const deadlineAt = closeAtHalf(race, race.seats, now, away);
  return deadlineAt === race.deadlineAt ? race : { ...race, deadlineAt };
}

export function expire(race, now) {
  if (race.endedAt !== null || now < race.deadlineAt) return race;
  return { ...race, endedAt: race.deadlineAt };
}

export function resumeRace(race, downtimeMs) {
  if (race.endedAt !== null || downtimeMs <= 0) return race;

  return {
    ...race,
    startAt: race.startAt + downtimeMs,
    deadlineAt: race.deadlineAt + downtimeMs,
    hardDeadlineAt: race.hardDeadlineAt + downtimeMs,
    seats: race.seats.map(seat => seat.advancedAt === null
      ? seat
      : { ...seat, advancedAt: seat.advancedAt + downtimeMs }),
  };
}

// The final standings with each player's time per find, sent once when the
// race ends (never on progress updates).
export function finalStandings(race) {
  return standings(race).map(row => ({ ...row, findMs: race.findMs?.[row.id] ?? null }));
}

export function raceSnapshot(race, seq) {
  return {
    runId: race.runId,
    seq,
    order: race.order,
    raceCount: race.order.length,
    startAt: race.startAt,
    deadlineAt: race.deadlineAt,
    hardDeadlineAt: race.hardDeadlineAt,
    seats: race.seats,
    progress: Object.fromEntries(race.seats.map(seat => [seat.id, seat.count])),
    standings: race.endedAt === null ? null : finalStandings(race),
  };
}
