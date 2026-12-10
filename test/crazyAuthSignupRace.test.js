import { beforeEach, describe, expect, it, vi } from 'vitest';
import mongoose from 'mongoose';

// Concurrent CrazyGames sign-ins for one account must end with one user row.
// Before the fix every request inserted its own row ("Skade92" twice, ~45K
// such groups in prod).

const db = vi.hoisted(() => ({ users: [] }));

// A token 'other:<id>' was issued to another CrazyGames game.
vi.mock('jsonwebtoken', () => ({ default: { verify: (token) => (token.startsWith('other:') ? { userId: token.slice(6), gameId: '20267' } : { userId: token, gameId: '24079' }) } }));
vi.mock('axios', () => ({ default: { get: async () => ({ data: { publicKey: 'k' } }) } }));
vi.mock('recachegoose', () => ({ default: { clearCache: () => {} } }));
vi.mock('../serverUtils/eloRankQuery.js', () => ({ computeEloRank: async () => 1 }));
vi.mock('../serverUtils/bannedIdentities.js', () => ({ findBannedIdentity: async () => null, bannedIdentityMessage: () => '' }));
vi.mock('../api/stampShop.js', () => ({ entitlementFields: () => ({}), defaultEntitlementFields: () => ({}) }));

vi.mock('../models/User.js', () => {
  const tick = () => new Promise(r => setTimeout(r, 5)); // a real DB round trip lets the requests interleave
  const matches = (u, f) => Object.entries(f).every(([k, v]) =>
    k === 'username' ? String(u.username).toLowerCase() === String(v).toLowerCase() : String(u[k]) === String(v));
  const query = (run) => {
    const q = {
      sortSpec: null,
      cache: () => q, collation: () => q,
      sort: (s) => { q.sortSpec = s; return q; },
      then: (ok, bad) => tick().then(() => run(q)).then(ok, bad),
    };
    return q;
  };
  class User {
    constructor(fields) { Object.assign(this, { _id: new mongoose.Types.ObjectId(), created_at: new Date(), ...fields }); }
    async save() { await tick(); db.users.push(this); }
    static findOne(f) {
      return query((q) => {
        const hits = db.users.filter(u => matches(u, f));
        if (q.sortSpec) hits.sort((a, b) => String(a._id).localeCompare(String(b._id)));
        return hits[0] || null;
      });
    }
    static async deleteOne({ _id }) { await tick(); db.users = db.users.filter(u => !u._id.equals(_id)); }
    static async findByIdAndUpdate() {}
  }
  return { default: User, USERNAME_COLLATION: {}, STARTING_ELO: 500 };
});

const { default: handler } = await import('../api/crazyAuth.js');

function call(body) {
  return new Promise((resolve) => {
    const res = { status: (code) => ({ json: (data) => resolve({ code, data }) }) };
    handler({ method: 'POST', body }, res);
  });
}

describe('crazyAuth sign-up race', () => {
  beforeEach(() => { db.users = []; });

  it('three simultaneous sign-ins create one account and all get it', async () => {
    const results = await Promise.all([1, 2, 3].map(() => call({ token: 'cg-1', username: 'Skade92' })));
    expect(db.users).toHaveLength(1);
    expect(db.users[0].username).toBe('Skade92');
    for (const r of results) {
      expect(r.code).toBe(200);
      expect(r.data.secret).toBe(db.users[0].secret);
      expect(String(r.data.accountId)).toBe(String(db.users[0]._id));
    }
  });

  it('a later sign-in for the same account reuses it', async () => {
    const first = await call({ token: 'cg-2', username: 'Bob' });
    const again = await call({ token: 'cg-2', username: 'Bob' });
    expect(db.users).toHaveLength(1);
    expect(again.data.secret).toBe(first.data.secret);
  });

  it('two different players with the same name still get two accounts', async () => {
    await Promise.all([call({ token: 'cg-a', username: 'Sam' }), call({ token: 'cg-b', username: 'Sam' })]);
    expect(db.users.map(u => u.crazyGamesId).sort()).toEqual(['cg-a', 'cg-b']);
  });

  it('refuses a token issued to another CrazyGames game, even for an existing account', async () => {
    const mine = await call({ token: 'cg-3', username: 'Eve' });
    const replay = await call({ token: 'other:cg-3', username: 'Eve' });
    expect(mine.code).toBe(200);
    expect(replay).toEqual({ code: 400, data: { error: 'Invalid token' } });
    expect(await call({ token: 'other:cg-new', username: 'Mallory' })).toMatchObject({ code: 400 });
    expect(db.users).toHaveLength(1);
  });
});
