#!/usr/bin/env node
// Drives all four private quiz modes over real sockets on an isolated server.
// Usage: node scripts/e2e/quizModes.mjs [--port 3977] [--raw]

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { parseArgs } from 'node:util';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { applyRaceFrame } from '../../shared/modes/party.js';

const { values: argv } = parseArgs({
  options: {
    port: { type: 'string', default: '3977' },
    raw: { type: 'boolean', default: false },
  },
});
const PORT = parseInt(argv.port, 10);
const URL = `ws://localhost:${PORT}/wg`;
const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const QUIZ_SENTENCE = 'Play the new modes on worldguessr.com for now';
const log = (...args) => console.log(new Date().toISOString().slice(11, 23), ...args);

// ---------- server ----------
function startServer(scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'wg-quiz-e2e-'))) {
  const env = {
    ...process.env,
    WS_PORT: String(PORT),
    REDIS_URI: '',
    MONGODB: '',
    DUEL_BOTS: 'off',
    TMP: scratch, TEMP: scratch, TMPDIR: scratch,
    UWS_HTTP_MAX_HEADERS_SIZE: '16384',
  };
  const child = spawn(process.execPath, ['ws/ws.js'], { cwd: REPO, env, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.on('data', (d) => { if (argv.raw) process.stdout.write(`[ws] ${d}`); });
  child.stderr.on('data', (d) => process.stderr.write(`[ws!] ${d}`));
  return { child, scratch };
}

async function stopServer(child) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  const stopped = new Promise(resolve => child.once('exit', resolve));
  child.kill();
  await stopped;
}

async function waitForServer(timeoutMs = 30000) {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    const ok = await new Promise((resolve) => {
      const ws = new WebSocket(URL);
      ws.onopen = () => { ws.close(); resolve(true); };
      ws.onerror = () => resolve(false);
    });
    if (ok) return;
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`ws server did not come up on ${URL}`);
}

class Client {
  constructor(label, version = 2) {
    this.label = label;
    this.version = version;
    this.game = null;
    this.inbox = [];
    this.waiters = new Set();
  }

  async connect(rejoinCode = this.rejoinCode) {
    this.ws = new WebSocket(URL);
    const verified = this.message('verify');
    this.ws.onopen = () => this.send({
      type: 'verify', secret: 'not_logged_in', platform: 'e2e', teamSupport: true,
      partyQuizVersion: this.version, rejoinCode,
    });
    this.ws.onmessage = ({ data }) => {
      const frame = JSON.parse(data);
      if (argv.raw) log(`[${this.label}] <<`, JSON.stringify(frame).slice(0, 350));
      this.inbox.push(frame);
      if (frame.type === 'verify') this.rejoinCode = frame.rejoinCode ?? rejoinCode;
      if (frame.type === 'game') this.game = frame.myId ? frame : { ...this.game, ...frame };
      if (frame.type === 'gameShutdown') this.game = null;
      if (frame.type === 'player' && this.game) {
        const { action, player, id } = frame;
        if (action === 'add') this.game.players.push(player);
        if (action === 'remove') this.game.players = this.game.players.filter(row => row.id !== id);
      }
      if (frame.type.startsWith('race')) this.game = applyRaceFrame(this.game, frame);
      for (const waiter of this.waiters) waiter(frame);
    };
    assert.equal((await verified).partyQuizVersion, 2);
    this.keepalive = setInterval(() => this.send({ type: 'pong' }), 10_000);
    return this;
  }

  send(frame) {
    if (argv.raw) log(`[${this.label}] >>`, frame);
    this.ws.send(JSON.stringify(frame));
  }

  wait(predicate, label) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.waiters.delete(read);
        reject(new Error(`${this.label} timed out waiting for ${label}`));
      }, 18_000);
      const read = frame => {
        if (!predicate(frame)) return;
        clearTimeout(timer);
        this.waiters.delete(read);
        resolve(frame);
      };
      this.waiters.add(read);
    });
  }

  message(type, test = () => true) {
    return this.wait(frame => frame.type === type && test(frame), type);
  }

  async state(test, label) {
    if (!test(this.game)) await this.message('game', () => test(this.game));
    assert.ok(test(this.game), label);
    return this.game;
  }

  get scope() {
    return { gameId: this.game.gameId, configRevision: this.game.configRevision };
  }

  async edit(options) {
    const accepted = this.message('partyOptionsAccepted');
    this.send({ type: 'setPrivateGameOptions', ...this.scope, ...options });
    const { configRevision } = await accepted;
    return this.state(game => game?.configRevision === configRevision && game.ready, 'configured lobby');
  }

  async join(host, requestId) {
    const joined = this.message('game', frame => frame.requestId === requestId);
    this.send({ type: 'joinPrivateGame', gameCode: host.game.code, requestId });
    return joined;
  }

  start() {
    this.send({ type: 'startGameHost', ...this.scope });
  }

  async reset() {
    this.send({ type: 'resetGame', ...this.scope, runId: this.game.runId, expectedPhase: this.game.state });
    return this.state(game => game?.state === 'waiting' && game.ready, 'reset lobby');
  }

  close() {
    clearInterval(this.keepalive);
    this.ws?.close();
  }
}

async function roster(client, count) {
  if (client.game.players.length === count) return;
  await client.wait(() => client.game?.players?.length === count, 'roster change');
}

async function startWith(a, b) {
  a.start();
  return Promise.all([a, b].map(client => client.state(game => game?.state === 'guess', 'open round')));
}

function picks(client, first, end) {
  const { runId, order } = client.game.race;
  for (let index = first; index < end; index++) {
    client.send({ type: 'racePick', runId, index, choice: order[index] });
  }
}

async function raceParties(a, b, old, restart) {
  log('Quiz creation, States, reconnect, Shapes and Countries');
  const invalid = a.message('gameCreateError', frame => frame.requestId === 'bad');
  a.send({ type: 'createPrivateGame', requestId: 'bad', partyOptions: { mode: 'states', region: 'Europe' } });
  await invalid;
  assert.equal(a.game, null);

  const abandoned = a.message('game', frame => frame.requestId === 'abandoned');
  a.send({ type: 'createPrivateGame', requestId: 'abandoned', partyOptions: { mode: 'states', region: 'AU' } });
  await abandoned;
  const cancelled = a.message('gameCreateCancelled', frame => frame.requestId === 'abandoned');
  a.send({ type: 'cancelPrivateGameCreate', requestId: 'abandoned' });
  await cancelled;
  assert.equal(a.game, null);

  const created = a.message('game', frame => frame.requestId === 'states');
  a.send({
    type: 'createPrivateGame', requestId: 'states',
    partyOptions: { mode: 'states', region: 'US' },
  });
  const first = await created;
  assert.equal(first.mode, 'states');
  assert.equal(first.lengthChoice, 'default');
  assert.equal(first.raceCount, 50);
  assert.ok(first.ready);
  const { gameId, code } = first;

  const incompatible = old.message('gameJoinError', frame => frame.requestId === 'legacy');
  old.send({ type: 'joinPrivateGame', gameCode: code, requestId: 'legacy' });
  assert.equal((await incompatible).error, QUIZ_SENTENCE);

  // An older host can still request ten, but both players get all of Italy.
  await a.edit({ mode: 'states', region: 'IT', lengthChoice: 10 });
  await b.join(a, 'join-states');
  await roster(a, 2);
  await startWith(a, b);
  const { order, runId, raceCount } = a.game.race;
  assert.equal(raceCount, 20);
  assert.equal(order.length, 20);
  assert.equal(new Set(order).size, 20);
  assert.ok(order.every(target => target.startsWith('IT-')));
  assert.deepEqual(b.game.race.order, order);
  const aId = a.game.myId;
  const bId = b.game.myId;

  const rejected = old.message('gameJoinError', frame => frame.error === QUIZ_SENTENCE);
  old.close();
  await old.connect(a.rejoinCode);
  await rejected;
  assert.notEqual(old.rejoinCode, a.rejoinCode);
  const responsive = old.message('gameJoinError', frame => frame.error === 'Invalid game code');
  old.send({ type: 'joinPrivateGame', gameCode: '000000' });
  await responsive;
  assert.equal(a.game.gameId, gameId);
  old.close();
  old.rejoinCode = undefined;

  const progress = a.message('raceProgress', frame => frame.changes.some(row => row.id === bId && row.count === 2));
  picks(b, 0, 2);
  await progress;
  picks(b, 0, 1);
  b.close();
  await a.state(game => game?.players.some(row => row.id === bId && row.disconnected), 'disconnected runner');
  const replayed = b.message('raceSnapshot', frame => frame.runId === runId);
  await b.connect();
  assert.equal((await replayed).progress[bId], 2);
  assert.equal(b.game.myId, bId);
  assert.equal(b.game.race.startAt, a.game.race.startAt);

  const nineteenth = b.message('raceProgress', frame => frame.changes.some(row => row.id === aId && row.count === 19));
  picks(a, 0, 19);
  assert.equal((await nineteenth).changes.find(row => row.id === aId).elapsedMs, null);
  const firstFinish = b.message('raceProgress', frame => frame.changes.some(row => row.id === aId && row.count === 20 && row.elapsedMs !== null));
  picks(a, 19, 20);
  const closing = await firstFinish;
  assert.ok(closing.deadlineAt < a.game.race.hardDeadlineAt);
  assert.equal(b.game.state, 'guess');

  const beforeRestart = b.game.race;
  const resumeA = a.message('raceSnapshot', frame => frame.runId === runId);
  const resumeB = b.message('raceSnapshot', frame => frame.runId === runId);
  await restart(a, b);
  const [restoredA, restoredB] = await Promise.all([resumeA, resumeB]);
  const downtime = restoredA.startAt - beforeRestart.startAt;
  assert.ok(downtime > 0);
  assert.equal(restoredA.deadlineAt, beforeRestart.deadlineAt + downtime);
  assert.equal(restoredA.seats.find(seat => seat.id === aId).elapsedMs,
    beforeRestart.seats.find(seat => seat.id === aId).elapsedMs);
  assert.equal(restoredB.progress[bId], 2);

  const final = a.message('raceFinish');
  picks(b, 2, order.length);
  const { standings } = await final;
  assert.deepEqual(standings.map(row => [row.id, row.rank, row.count]), [[aId, 1, 20], [bId, 2, 20]]);
  await a.state(game => game?.state === 'end', 'race end');
  assert.deepEqual(a.game.race.standings, standings);

  await a.reset();
  const fullStates = await a.edit({ mode: 'states', region: 'US' });
  assert.equal(fullStates.raceCount, 50);
  await startWith(a, b);
  assert.equal(a.game.race.raceCount, 50);
  assert.equal(a.game.race.order.length, 50);
  assert.equal(new Set(a.game.race.order).size, 50);
  assert.ok(a.game.race.order.every(target => target.startsWith('US-')));
  assert.deepEqual(b.game.race.order, a.game.race.order);

  const fortyNinth = b.message('raceProgress', frame => frame.changes.some(row => row.id === aId && row.count === 49));
  picks(a, 0, 49);
  assert.equal((await fortyNinth).changes.find(row => row.id === aId).elapsedMs, null);
  const fullFinish = b.message('raceProgress', frame => frame.changes.some(row => row.id === aId && row.count === 50 && row.elapsedMs !== null));
  picks(a, 49, 50);
  await fullFinish;
  const fullResults = a.message('raceFinish');
  picks(b, 0, 50);
  assert.deepEqual(Object.fromEntries((await fullResults).standings.map(row => [row.id, row.count])), { [aId]: 50, [bId]: 50 });
  await a.state(game => game?.state === 'end', 'full States race end');

  await a.reset();
  await a.edit({ mode: 'shapes', region: 'Europe', lengthChoice: 10 });
  await startWith(a, b);
  const shapes = a.game.race;
  assert.equal(shapes.order.length, 10);
  assert.deepEqual(b.game.race.order, shapes.order);
  assert.equal(a.game.timePerRound, 0);
  a.send({ type: 'racePick', runId: shapes.runId, index: 0, choice: shapes.order[1] });
  const snapshot = a.message('raceSnapshot', frame => frame.runId === shapes.runId);
  a.send({ type: 'raceResync', runId: shapes.runId });
  assert.equal((await snapshot).progress[aId], 0);
  const twoFound = b.message('raceProgress', frame => frame.changes.some(row => row.id === aId && row.count === 2));
  picks(a, 0, 2);
  await twoFound;
  assert.equal(b.game.race.progress[bId], 0);
  const shapeResults = a.message('raceFinish');
  picks(a, 2, 10);
  picks(b, 0, 10);
  assert.ok((await shapeResults).standings.every(row => row.count === 10 && row.elapsedMs != null));
  await a.state(game => game?.state === 'end', 'Shapes end');
  await a.reset();

  await a.edit({ mode: 'countries', region: 'all', islands: true, lengthChoice: 10 });
  assert.equal(a.game.gameId, gameId);
  assert.equal(a.game.code, code);
  assert.equal(a.game.raceCount, 10);
  assert.ok(a.game.islands);
  a.start();
  await a.state(game => game?.state === 'getready', 'race countdown');
  b.close();
  await a.state(game => game?.state === 'waiting' && !game.runId, 'quorum recheck');
  await b.connect();
  await b.state(game => game?.state === 'waiting', 'waiting rejoin');
  await startWith(a, b);
  assert.notEqual(runId, a.game.runId);
  a.send({ type: 'resetGame', ...a.scope, runId, expectedPhase: 'guess' });
  assert.deepEqual(b.game.race.order, a.game.race.order);
  a.send({ type: 'racePick', runId, index: 0, choice: a.game.race.order[0] });
  const noStaleProgress = a.message('raceSnapshot', frame => frame.runId === a.game.runId);
  a.send({ type: 'raceResync', runId: a.game.runId });
  assert.equal((await noStaleProgress).progress[aId], 0);

  const countryResults = a.message('raceFinish');
  b.send({ type: 'leaveGame' });
  picks(a, 0, 10);
  assert.deepEqual((await countryResults).standings.map(row => [row.id, row.count, row.rank, row.left]),
    [[aId, 10, 1, false], [bId, 0, null, true]]);
  await a.state(game => game?.state === 'end', 'Countries end');
  await a.reset();
  await a.edit({ mode: 'classic', rounds: 4, timePerRound: 20, nm: true, showRoadName: false });
  assert.equal(a.game.code, code);
  await b.join(a, 'classic');
  await roster(a, 2);
}

async function scoredParties(a, b, legacy) {
  log('Classic teams, compatibility and Capitals');
  const { configRevision, locations, disableEmotes } = a.game;
  const beforeEdit = a.inbox.length;
  await a.edit({ mode: 'classic', rounds: 4, timePerRound: 20, nm: true, showRoadName: false });
  assert.equal(a.game.configRevision, configRevision);
  await a.edit({ mode: 'classic', disableEmotes: !disableEmotes });
  assert.equal(a.game.configRevision, configRevision + 1);
  assert.equal(a.game.disableEmotes, !disableEmotes);
  assert.deepEqual(a.game.locations, locations);
  assert.ok(!a.inbox.slice(beforeEdit).some(frame => frame.type === 'generating'));

  await legacy.connect();
  await legacy.join(a, 'legacy-classic');
  await roster(a, 3);
  const refusal = a.message('partyOptionsRejected', frame => frame.reason === 'quizUnsupported');
  a.send({ type: 'setPrivateGameOptions', ...a.scope, mode: 'capitals' });
  assert.equal((await refusal).state.mode, 'classic');
  assert.equal(a.game.players.length, 3);
  legacy.send({ type: 'leaveGame' });
  await roster(a, 2);

  const teamEnabled = a.message('game', frame => frame.teamGame);
  a.send({ type: 'setTeamConfig', enabled: true, scoring: 'average', allowTeamPick: true });
  assert.equal((await teamEnabled).allowTeamPick, true);
  const teams = a.game.players.map(row => [row.id, row.team]);
  const { gameId, code } = a.game;
  const stale = a.scope;

  const mode = 'capitals';
  for (const untimed of [false, true]) {
    await a.edit({
      mode, region: 'Europe', lengthChoice: 5, timePerRound: untimed ? 86_400 : 10,
      disableChat: false, disableEmotes: !untimed,
    });
    assert.equal(a.game.teamGame, false);
    assert.equal(a.game.rounds, 5);
    assert.equal(a.game.gameId, gameId);
    assert.equal(a.game.disableChat, true);
    assert.equal(a.game.disableEmotes, !untimed);

    const rejected = a.message('partyOptionsRejected', frame => frame.reason === 'stalePartyOptions');
    a.send({ type: 'setPrivateGameOptions', ...stale, mode: 'classic' });
    assert.equal((await rejected).state.mode, mode);

    if (untimed) {
      a.start();
      await a.state(game => game?.state === 'getready', 'first countdown');
      b.close();
      await a.state(game => game?.state !== 'getready', 'countdown ended');
      assert.equal(a.game.state, 'waiting');
      assert.equal(a.game.runId, null);
      const rejoined = b.message('game', frame => frame.gameId === gameId && frame.state === 'waiting');
      await b.connect();
      await rejoined;
    }

    await startWith(a, b);
    const { runId, locations } = a.game;
    const { lat, long } = locations[0];
    const notified = b.message('place', frame => frame.id === a.game.myId);
    a.send({ type: 'place', runId: 'prior', round: 1, latLong: [0, 0], final: true });
    a.send({ type: 'place', runId, round: 1, latLong: [lat, long], final: true });
    const locked = await notified;
    assert.equal(locked.runId, runId);
    assert.ok(!('latLong' in locked));
    assert.equal(b.game.players.find(row => row.id === a.game.myId).guess, null);

    b.send({ type: 'place', runId, round: 1, latLong: [0, 0], final: false });
    if (!untimed) {
      b.send({ type: 'place', runId, round: 1, latLong: [lat, long], final: true });
    } else {
      const forced = a.message('game', frame => frame.state === 'guess' && frame.nextEvtTime - Date.now() < 1500);
      a.send({ type: 'forceEndRound', gameId, runId, round: 1, expectedPhase: 'guess' });
      await forced;
    }
    await a.state(game => game?.state === 'getready' && game.roundPoints?.round === 1, 'scored reveal');
    assert.equal(a.game.roundPoints.points[a.game.myId], 5000);
    assert.deepEqual([a.game.roundHistory[0].players[b.game.myId].lat, a.game.roundHistory[0].players[b.game.myId].long], [0, 0]);
    await a.reset();
  }

  await a.edit({ mode: 'classic' });
  assert.equal(a.game.gameId, gameId);
  assert.equal(a.game.code, code);
  assert.equal(a.game.teamGame, true);
  assert.equal(a.game.teamScoring, 'average');
  assert.equal(a.game.allowTeamPick, true);
  assert.equal(a.game.rounds, 4);
  assert.equal(a.game.timePerRound, 20_000);
  assert.equal(a.game.nm, true);
  assert.equal(a.game.showRoadName, false);
  assert.deepEqual(a.game.players.map(row => [row.id, row.team]), teams);
}

async function confirmedHop(a, b, destination) {
  log('Confirmed room switch validates the destination before leaving');
  await destination.connect();
  const opening = destination.message('game', frame => frame.requestId === 'destination');
  destination.send({
    type: 'createPrivateGame', requestId: 'destination',
    partyOptions: { mode: 'states', region: 'CA' },
  });
  await opening;
  const locked = destination.message('game', frame => frame.locked);
  destination.send({ type: 'setPartySecurity', gameId: a.game.gameId, allowGuests: false });
  destination.send({ type: 'setPartySecurity', locked: true });
  assert.equal((await locked).allowGuests, true);

  const fromGameId = a.game.gameId;
  const gameCode = destination.game.code;
  const wrongRoom = a.message('gameJoinError', frame => frame.requestId === 'stale-switch');
  a.send({ type: 'joinPrivateGame', requestId: 'stale-switch', gameCode, fromGameId: 'previous-room' });
  assert.equal((await wrongRoom).error, 'Your party changed. Try again');
  const refusal = a.message('gameJoinError', frame => frame.requestId === 'locked-switch');
  a.send({ type: 'joinPrivateGame', requestId: 'locked-switch', gameCode, fromGameId });
  assert.equal((await refusal).error, 'This party is locked');
  assert.equal(a.game.gameId, fromGameId);
  assert.equal(b.game.gameId, fromGameId);

  const unlocked = destination.message('game', frame => !frame.locked);
  destination.send({ type: 'setPartySecurity', gameId: destination.game.gameId, locked: false, allowGuests: false });
  assert.equal((await unlocked).allowGuests, true, 'guest hosts cannot exclude guests');
  const joined = a.message('game', frame => frame.requestId === 'confirmed-switch');
  const disbanded = b.message('gameShutdown');
  const messageIndex = a.inbox.length;
  a.send({ type: 'joinPrivateGame', requestId: 'confirmed-switch', gameCode, fromGameId });
  assert.equal((await joined).gameId, destination.game.gameId);
  await disbanded;
  assert.ok(a.inbox.slice(messageIndex).every(frame => frame.type !== 'gameShutdown'));
}

let { child, scratch } = startServer();
const clients = [new Client('Host'), new Client('Runner'), new Client('Legacy', 0)];
const destination = new Client('Destination');
let exitCode = 1;
try {
  await waitForServer();
  await Promise.all(clients.map(client => client.connect()));
  await raceParties(...clients, async (...rejoiners) => {
    for (const client of rejoiners) client.close();
    await stopServer(child);
    ({ child } = startServer(scratch));
    await waitForServer();
    await Promise.all(rejoiners.map(client => client.connect()));
  });
  await scoredParties(...clients);
  await confirmedHop(clients[0], clients[1], destination);
  exitCode = 0;
  log('All quiz party checks passed');
} catch (error) {
  console.error(error);
} finally {
  for (const client of [...clients, destination]) client.close();
  await stopServer(child);
  fs.rmSync(scratch, { recursive: true, force: true });
  process.exit(exitCode);
}
