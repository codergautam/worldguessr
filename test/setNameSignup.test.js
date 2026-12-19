import { beforeEach, describe, expect, it, vi } from 'vitest';

// api/setName.js decides `firstUsername`, which the web's one Google / Apple
// sign_up depends on (components/auth/signInEvent.js), and writes the
// first-touch `acquisition` record only on an account's first name.

const db = vi.hoisted(() => ({ users: [] }));

vi.mock('discord-webhook-node', () => ({ Webhook: class {} }));
vi.mock('../api/publicAccount.js', () => ({ USERNAME_CHANGE_COOLDOWN: 30 * 24 * 60 * 60 * 1000 }));
vi.mock('../models/Map.js', () => ({ default: { find: async () => [] } }));
vi.mock('../serverUtils/cacheBus.js', () => ({ syncedClearCache: () => {} }));
vi.mock('../serverUtils/syncForumUser.js', () => ({ syncForumUser: () => {} }));
vi.mock('../components/utils/userStatsService.js', () => ({ default: { recordGameStats: async () => {} } }));
vi.mock('../models/ModerationLog.js', () => ({ default: { create: async () => {} } }));
vi.mock('../models/Report.js', () => ({ default: { updateMany: async () => {} } }));
vi.mock('../models/NameChangeRequest.js', () => ({ default: { findOne: async () => null, create: async () => ({ _id: 'r1' }) } }));
vi.mock('../serverUtils/usernameRules.js', () => ({
  validateUsernameFormat: () => null,
  isUsernameTaken: async (name) => db.users.some((u) => u.username && u.username.toLowerCase() === name.toLowerCase()),
}));
vi.mock('../models/User.js', () => {
  const findOne = (filter) => {
    const hit = () => db.users.find((u) => u.secret === filter.secret) || null;
    const q = {
      select: () => q,
      lean: async () => { const u = hit(); return u ? JSON.parse(JSON.stringify(u)) : null; },
      then: (ok, bad) => Promise.resolve(hit()).then(ok, bad),
    };
    return q;
  };
  return { default: { findOne } };
});

const { default: handler } = await import('../api/setName.js');

function call(body) {
  return new Promise((resolve) => {
    const res = { status: (code) => ({ json: (data) => resolve({ code, data }) }) };
    handler({ method: 'POST', body }, res);
  });
}

function user(fields) {
  const u = { _id: { toString: () => 'id-' + fields.secret }, lastNameChange: new Date(0), save: async () => {}, ...fields };
  db.users.push(u);
  return u;
}

const LANDED = '2026-12-08T10:00:00.000Z';
const acquisition = { utm_source: 'google', utm_campaign: 'search-us', gclid: 'g1', landing_path: '/', landed_at: LANDED };

describe('api/setName firstUsername and acquisition', () => {
  beforeEach(() => { db.users = []; });

  it('a first name is firstUsername and stores the first touch', async () => {
    const u = user({ secret: 's1' });
    const r = await call({ token: 's1', username: 'geo_kid', acquisition });
    expect(r).toEqual({ code: 200, data: { success: true, firstUsername: true } });
    expect(u.username).toBe('geo_kid');
    expect(u.acquisition).toEqual({
      utm_source: 'google', utm_campaign: 'search-us', gclid: 'g1', landing_path: '/', landed_at: new Date(LANDED),
    });
  });

  it('a rename is not firstUsername and never writes acquisition', async () => {
    const u = user({ secret: 's2', username: 'old_name' });
    const r = await call({ token: 's2', username: 'new_name', acquisition });
    expect(r.data).toEqual({ success: true, firstUsername: false });
    expect(u.username).toBe('new_name');
    expect(u.acquisition).toBeUndefined();
  });

  it('an existing acquisition record is never replaced', async () => {
    const kept = { utm_source: 'bing' };
    const u = user({ secret: 's3', acquisition: kept });
    await call({ token: 's3', username: 'geo_kid', acquisition });
    expect(u.acquisition).toBe(kept);
  });

  it('hostile acquisition input is reduced or dropped', async () => {
    const u = user({ secret: 's4' });
    await call({ token: 's4', username: 'geo_kid', acquisition: { utm_source: { $ne: 1 }, email: 'a@b.com' } });
    expect(u.acquisition).toBeUndefined();
    const v = user({ secret: 's5' });
    await call({ token: 's5', username: 'geo_kid2', acquisition: 'nope' });
    expect(v.acquisition).toBeUndefined();
  });

  it('the client retry of a first name that was already saved succeeds as firstUsername', async () => {
    // retryFetch re-sent the request after the first one saved the name.
    user({ secret: 's6', username: 'geo_kid' });
    const r = await call({ token: 's6', username: 'geo_kid' });
    expect(r).toEqual({ code: 200, data: { success: true, firstUsername: true } });
  });

  it('the same retry on an account that was renamed before is not firstUsername', async () => {
    user({ secret: 's7', username: 'geo_kid', lastNameChange: new Date(Date.now() - 1000) });
    const r = await call({ token: 's7', username: 'geo_kid' });
    expect(r.data).toEqual({ success: true, firstUsername: false });
  });

  it('a name another account holds is still taken', async () => {
    user({ secret: 's8', username: 'Geo_Kid' });
    user({ secret: 's9' });
    const r = await call({ token: 's9', username: 'geo_kid' });
    expect(r.code).toBe(400);
  });

  it('an account under a forced rename gets no shortcut for its current name', async () => {
    user({ secret: 's10', username: 'bad_name', pendingNameChange: true });
    const r = await call({ token: 's10', username: 'bad_name' });
    expect(r.code).toBe(400);
  });
});
