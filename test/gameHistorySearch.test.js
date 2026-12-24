import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import mongoose from 'mongoose';
import User from '../models/User.js';
import Game from '../models/Game.js';
import gameHistory from '../api/gameHistory.js';

const uri = process.env.MONGO_TEST_URI;
const dbName = 'wg_history_search_' + new mongoose.Types.ObjectId();

describe.skipIf(!uri)('History player search', () => {
  beforeAll(async () => {
    await mongoose.connect(uri, { dbName, autoIndex: false });
    const { insertedId } = await User.collection.insertOne({ username: 'Alex', secret: 'test' });
    const me = { username: 'Alex', accountId: String(insertedId), team: 'a' };
    const other = { username: 'Alex.J', accountId: 'other', team: 'b' };
    await Game.collection.insertMany([
      { gameId: 'unrelated', gameType: 'ranked_duel', players: [other] },
      { gameId: 'solo', gameType: 'singleplayer', players: [me] },
      { gameId: 'race', gameType: 'singleplayer', settings: { mode: 'countries' }, players: [me] },
      { gameId: 'scored', gameType: 'singleplayer', settings: { mode: 'capitals' }, players: [me] },
      { gameId: 'guest', settings: { mode: 'countries' }, gameType: 'private_multiplayer', players: [me, { username: 'Jo', accountId: null }] },
      { gameId: 'duel', gameType: 'ranked_duel', players: [me, other] },
      { gameId: 'teammate', gameType: '2v2', players: [me, { ...other, team: 'a' }] },
    ].map((game, i) => ({ ...game, endedAt: new Date(10000 - i), createdAt: new Date(10000 - i) })));
  });

  afterAll(async () => {
    if (mongoose.connection.name === dbName) await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });

  async function search(player, page = 1, gameType = '') {
    const res = { status(code) { expect(code).toBe(200); return this; }, json(data) { return data; } };
    return gameHistory({ method: 'POST', body: { secret: 'test', player, gameType, page, limit: 1 } }, res);
  }

  it('omits solo and party quizzes before paginating for pre-2.6 clients', async () => {
    const res = { status(code) { expect(code).toBe(200); return this; }, json(data) { return data; } };
    const old = await gameHistory({ method: 'POST', body: { secret: 'test', page: 1, limit: 2 } }, res);
    expect(old.games.map(game => game.gameId)).toEqual(['solo', 'duel']);
    expect(old.pagination).toMatchObject({ totalGames: 3, totalPages: 2 });
    expect(old.typeCounts).toEqual({ singleplayer: 1, ranked_duel: 1, '2v2': 1 });
    const current = await search('', 2);
    expect(current.games[0].gameId).toBe('race');
    expect(current.pagination.totalGames).toBe(6);
  });

  it('matches only other players in the signed-in account’s games before pagination', async () => {
    const first = await search('  LeX  ');
    expect(first.pagination).toMatchObject({ totalGames: 2, totalPages: 2 });
    expect(first.games[0].gameId).toBe('duel');
    expect((await search('lex', 2)).games[0].gameId).toBe('teammate');
    expect((await search('jo')).games[0].gameId).toBe('guest');
  });

  it('counts all matching types before applying the dropdown or paging', async () => {
    const all = await search('', 1, 'singleplayer');
    expect(all.games.map(game => game.gameId)).toEqual(['solo']);
    expect(all.typeCounts).toEqual({ singleplayer: 1, quiz: 2, ranked_duel: 1, private_multiplayer: 1, '2v2': 1 });
    const quizzes = await search('', 1, 'quiz');
    expect(quizzes.pagination).toMatchObject({ totalGames: 2, totalPages: 2 });
    expect(quizzes.games[0].gameId).toBe('race');
    expect((await search('', 2, 'quiz')).games[0].gameId).toBe('scored');
    const team = await search('lex', 1, '2v2');
    expect(team.games.map(game => game.gameId)).toEqual(['teammate']);
    expect(team.pagination).toMatchObject({ totalGames: 1, totalPages: 1 });
    expect(team.typeCounts).toEqual({ ranked_duel: 1, '2v2': 1 });
    const empty = await search('lex', 1, 'daily_challenge');
    expect(empty.games).toEqual([]);
    expect(empty.pagination.totalGames).toBe(0);
    expect(empty.typeCounts).toEqual(team.typeCounts);
  });

  it('searches another player’s games for staff only', async () => {
    const { insertedId } = await User.collection.insertOne({ username: 'Mod', secret: 'mod', staff: true });
    const targetUserId = String((await User.collection.findOne({ username: 'Alex' }))._id);
    const call = async (secret) => {
      let status;
      const res = { status(code) { status = code; return this; }, json(data) { return { status, ...data }; } };
      return gameHistory({ method: 'POST', body: { secret, targetUserId, player: 'lex', gameType: '', page: 1, limit: 10 } }, res);
    };
    const found = await call('mod');
    expect(found.games.map(game => game.gameId)).toEqual(['duel', 'teammate']);
    expect((await call('test')).status).toBe(403);
    await User.collection.deleteOne({ _id: insertedId });
  });

  it('treats punctuation literally and restores all games when cleared', async () => {
    expect((await search('le')).games).toEqual([]);
    expect((await search('x.j')).pagination.totalGames).toBe(2);
    expect((await search('.*j')).games).toEqual([]);
    expect((await search('  ')).pagination.totalGames).toBe(6);
    expect((await search()).pagination.totalGames).toBe(6);
  });

  it('lists and counts a game the moment it is saved, on top of the kept counts', async () => {
    expect((await search('')).typeCounts.ranked_duel).toBe(1);
    const accountId = String((await User.collection.findOne({ username: 'Alex' }))._id);
    const now = new Date();
    await Game.collection.insertOne({ gameId: 'fresh', gameType: 'ranked_duel', endedAt: now, createdAt: now,
      players: [{ username: 'Alex', accountId }, { username: 'Sam', accountId: 'sam' }] });
    const after = await search('');
    expect(after.games[0].gameId).toBe('fresh');
    expect(after.typeCounts.ranked_duel).toBe(2);
    expect(after.pagination.totalGames).toBe(7);
    await Game.collection.deleteOne({ gameId: 'fresh' });
  });
});
