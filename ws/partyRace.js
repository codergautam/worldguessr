import { standings } from '../shared/modes/partyRaceStandings.js';

export { standings };

const CLOSING_MS = 30_000;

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

function updateSeat(race, seat, changes, now, deadlineAt = race.deadlineAt) {
  const seats = race.seats.map(row => row === seat ? { ...row, ...changes } : row);
  const ended = seats.every(row => row.left || row.elapsedMs !== null);
  return { ...race, seats, deadlineAt, endedAt: ended ? now : null };
}

export function acceptPick(race, playerId, pick, now) {
  if (!isOpen(race, now) || pick?.runId !== race.runId) return race;

  const seat = race.seats.find(row => row.id === playerId);
  if (!seat || seat.left || seat.elapsedMs !== null ||
      seat.count !== pick.index || race.order[seat.count] !== pick.choice) return race;

  const count = seat.count + 1;
  const finished = count === race.order.length;
  let deadlineAt = race.deadlineAt;
  if (finished && !race.seats.some(row => row.elapsedMs !== null)) {
    deadlineAt = Math.min(race.hardDeadlineAt, now + CLOSING_MS);
  }

  const elapsedMs = finished ? now - race.startAt : null;
  return updateSeat(race, seat, { count, advancedAt: now, elapsedMs }, now, deadlineAt);
}

export function depart(race, playerId, now) {
  if (!isOpen(race, now)) return race;

  const seat = race.seats.find(row => row.id === playerId);
  return seat && !seat.left ? updateSeat(race, seat, { left: true }, now) : race;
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
    standings: race.endedAt === null ? null : standings(race),
  };
}
