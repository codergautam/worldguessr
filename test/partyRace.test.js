import assert from 'node:assert/strict';
import { test, vi } from 'vitest';
import Game from '../ws/classes/Game.js';
import MapModel from '../models/Map.js';
import { getMode } from '../shared/modes/catalog.js';
import { prepareQuizOptions } from '../ws/partyOptions.js';
import { acceptPick, createRace, depart, expire, hasQuorum, resumeRace, standings } from '../ws/partyRace.js';

const startAt = 1_000;

function setup(order = ['US', 'CA'], starterIds = ['a', 'b'], runId = 'run-1') {
  return createRace({ runId, order, starterIds, startAt });
}

function pick(race, playerId, index, now) {
  return acceptPick(race, playerId, { runId: race.runId, index, choice: race.order[index] }, now);
}

test('quorum counts distinct connected starters at Start and GO', () => {
  assert.equal(hasQuorum(['a', 'b'], ['a', 'spectator']), false);
  assert.equal(hasQuorum(['a', 'a', 'b'], ['a', 'a']), false);
  assert.equal(hasQuorum(['a', 'b', 'c'], ['a', 'c']), true);
});

test('picks accept only consecutive matching targets from the current run and seat', () => {
  const race = setup();
  assert.equal(pick(race, 'a', 0, startAt - 1), race);
  assert.equal(pick(race, 'spectator', 0, startAt), race);
  assert.equal(pick(race, 'a', 1, startAt), race);
  const valid = { runId: race.runId, index: 0, choice: 'US' };
  for (const patch of [{ runId: 'old' }, { index: '0' }, { choice: 'CA' }]) {
    assert.equal(acceptPick(race, 'a', { ...valid, ...patch }, startAt), race);
  }

  const first = pick(race, 'a', 0, startAt);
  assert.equal(pick(first, 'a', 0, startAt), first);
  const second = pick(first, 'a', 1, startAt);
  assert.equal(race.seats[0].count, 0);
  assert.equal(first.seats[0].count, 1);
  assert.equal(second.seats[0].count, 2);
  assert.equal(second.seats[1].count, 0);
});

test('the first finish opens a capped window and the deadline is exclusive', () => {
  const race = setup(['US'], ['a', 'b', 'c']);
  const first = pick(race, 'a', 0, startAt + 2_000);
  assert.equal(first.deadlineAt, startAt + 32_000);
  assert.equal(first.hardDeadlineAt, startAt + 120_000);

  const deadline = first.deadlineAt;
  const second = pick(first, 'b', 0, deadline - 1);
  assert.equal(second.seats[1].elapsedMs, 31_999);
  assert.equal(second.deadlineAt, deadline);
  assert.equal(pick(second, 'c', 0, deadline), second);
  assert.equal(pick(second, 'c', 0, deadline + 1), second);

  const nearHardStop = pick(race, 'a', 0, race.hardDeadlineAt - 1);
  assert.equal(nearHardStop.deadlineAt, race.hardDeadlineAt);
  assert.equal(pick(race, 'a', 0, race.hardDeadlineAt), race);
  assert.equal(setup(['US', 'CA', 'MX', 'BR', 'AR', 'CL', 'PE']).hardDeadlineAt, startAt + 140_000);
});

test('equal finish times tie in seat order and everyone finishing ends early', () => {
  let race = setup(['US'], ['a', 'b', 'c']);
  race = pick(race, 'b', 0, startAt + 100);
  assert.equal(pick(race, 'b', 0, startAt + 200), race);
  race = pick(race, 'a', 0, startAt + 100);
  race = pick(race, 'c', 0, startAt + 200);
  assert.equal(race.endedAt, startAt + 200);
  assert.deepEqual(standings(race).map(({ id, rank, elapsedMs }) => [id, rank, elapsedMs]),
    [['a', 1, 100], ['b', 1, 100], ['c', 3, 200]]);
  assert.equal(expire(race, race.deadlineAt), race);
});

test('departed finishers keep their time and unfinished departures stop blocking the end', () => {
  let race = pick(setup(['US'], ['a', 'b', 'c']), 'a', 0, startAt + 100);
  race = depart(race, 'a', startAt + 200);
  race = depart(race, 'b', startAt + 300);
  assert.equal(race.endedAt, null);
  assert.equal(pick(race, 'b', 0, startAt + 400), race);
  assert.equal(depart(race, 'b', startAt + 400), race);

  race = depart(race, 'c', startAt + 500);
  assert.equal(race.endedAt, startAt + 500);
  assert.deepEqual(standings(race).map(({ id, rank, elapsedMs }) => [id, rank, elapsedMs]),
    [['a', 1, 100], ['b', null, null], ['c', null, null]]);
});

test('a late tick freezes the deadline and ranks partial progress by count, then arrival', () => {
  let race = setup(['US', 'CA', 'MX'], ['a', 'b', 'c', 'd', 'e', 'f']);
  assert.deepEqual(standings(race).map(({ rank }) => rank), [1, 1, 1, 1, 1, 1]);
  race = pick(race, 'a', 0, startAt + 200);
  race = pick(race, 'b', 0, startAt + 100);
  race = pick(race, 'c', 0, startAt + 300);
  race = pick(race, 'c', 1, startAt + 400);
  race = pick(race, 'd', 0, startAt + 200);
  assert.equal(expire(race, race.deadlineAt - 1), race);

  const ended = expire(race, race.deadlineAt + 500);
  assert.equal(ended.endedAt, race.deadlineAt);
  assert.equal(pick(ended, 'c', 2, race.deadlineAt + 501), ended);
  assert.deepEqual(standings(ended).map(({ id, rank, elapsedMs }) => [id, rank, elapsedMs]),
    [['c', 1, null], ['b', 2, null], ['a', 3, null], ['d', 3, null], ['e', 5, null], ['f', 5, null]]);
});

test('restart shifts live clocks, preserves confirmed progress and rejects picks from a prior run', () => {
  const race = setup();
  const countdown = resumeRace(race, 500);
  assert.equal(pick(countdown, 'a', 0, startAt), countdown);

  let closing = pick(countdown, 'a', 0, countdown.startAt + 100);
  closing = pick(closing, 'a', 1, countdown.startAt + 200);
  closing = pick(closing, 'b', 0, countdown.startAt + 500);
  const restored = resumeRace(JSON.parse(JSON.stringify(closing)), 700);
  for (const field of ['startAt', 'hardDeadlineAt', 'deadlineAt']) {
    assert.equal(restored[field], closing[field] + 700);
  }
  assert.equal(restored.seats[0].elapsedMs, 200);
  assert.equal(restored.seats[1].count, 1);
  assert.equal(restored.seats[1].advancedAt, closing.seats[1].advancedAt + 700);

  const ended = pick(restored, 'b', 1, restored.startAt + 600);
  assert.equal(resumeRace(ended, 100), ended);
  const replay = setup(race.order, ['a', 'b'], 'run-2');
  assert.equal(acceptPick(replay, 'a', { runId: race.runId, index: 0, choice: 'US' }, startAt), replay);
});

test('US States samples 20 distinct race targets by default and uses all 50 when requested', () => {
  const short = prepareQuizOptions(undefined, { mode: 'states', region: 'US' });
  assert.equal(short.active.raceCount, 20);
  assert.equal(short.order.length, 20);
  assert.equal(new Set(short.order).size, 20);

  const full = prepareQuizOptions(short.preference, { mode: 'states', lengthChoice: 'all' });
  assert.equal(full.active.raceCount, 50);
  assert.equal(full.order.length, 50);
  assert.equal(new Set(full.order).size, 50);
  assert.ok(short.order.every(target => full.order.includes(target)));

  const outsideShort = full.order.find(target => !short.order.includes(target));
  const race = setup(short.order);
  assert.equal(acceptPick(race, 'a', { runId: race.runId, index: 0, choice: outsideShort }, startAt), race);
});

test('each States race uses every eligible board code and the full World respects islands', () => {
  const { boardSizes } = getMode('states');
  for (const [region, size] of Object.entries(boardSizes)) {
    const race = prepareQuizOptions(undefined, { mode: 'states', region, lengthChoice: 'all' });
    assert.equal(race.error, undefined, region);
    assert.equal(race.active.raceCount, size, region);
    assert.equal(new Set(race.order).size, size, region);
    assert.ok(race.order.every(code => code.startsWith(region + '-')), region);
  }

  for (const [islands, size] of [[false, 155], [true, 195]]) {
    const race = prepareQuizOptions(undefined, { mode: 'countries', region: 'all', islands, lengthChoice: 'all' });
    assert.equal(race.error, undefined);
    assert.equal(race.active.raceCount, size);
    assert.equal(new Set(race.order).size, size);
  }
});

test('a missing Classic map is reported and a late map response cannot overwrite a new board', async () => {
  const game = new Game('missing-party-map', { location: 'missing', rounds: 1 });
  const allLocations = [{ lat: 48, long: 2, country: 'FR' }];
  const lookup = vi.spyOn(MapModel, 'findOne');
  let finishOldLookup;
  try {
    lookup.mockResolvedValueOnce(null);
    await game.refreshPartyLocations(allLocations);
    assert.equal(game.partyReady(), false);
    assert.equal(game.partyMapUnavailable, true);

    lookup.mockImplementationOnce(() => new Promise(resolve => { finishOldLookup = resolve; }));
    const stale = game.refreshPartyLocations(allLocations);
    assert.equal(game.partyMapUnavailable, false);

    game.location = 'all';
    await game.refreshPartyLocations(allLocations);
    finishOldLookup({ data: [{ lat: 1, lng: 0 }] });
    await stale;
    assert.equal(game.partyReady(), true);
    assert.equal(game.partyMapUnavailable, false);
    assert.deepEqual(game.locations, allLocations);
  } finally {
    lookup.mockRestore();
  }
});
