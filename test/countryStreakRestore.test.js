import { beforeEach, describe, expect, it, vi } from 'vitest';

// A staff-restored country streak: api/support/restoreCountryStreak stores it
// on the account, api/claimCountryStreak hands it to one client exactly once,
// and the login response advertises it until then.

const db = vi.hoisted(() => ({ users: [], actions: [], cleared: [], modLogs: [] }));

vi.mock('../models/User.js', () => {
  const matches = (u, f) => Object.entries(f).every(([k, v]) => {
    if (v && typeof v === 'object' && '$ne' in v) return (u[k] ?? null) !== v.$ne;
    if (k === 'username') return u.username.toLowerCase() === String(v).toLowerCase();
    return String(u[k]) === String(v);
  });
  const q = (fn) => {
    const query = { select: () => query, lean: () => query, collation: () => query, then: (ok, bad) => Promise.resolve().then(fn).then(ok, bad) };
    return query;
  };
  return {
    default: {
      findOne: (f) => q(() => db.users.find((u) => matches(u, f)) || null),
      findById: (id) => q(() => db.users.find((u) => u._id === String(id)) || null),
      updateOne: async (f, upd) => { const u = db.users.find((x) => matches(x, f)); if (u) Object.assign(u, upd.$set); },
      // Atomic in Mongo; here the read and the write run in one synchronous step.
      findOneAndUpdate: (f, upd) => q(() => {
        const u = db.users.find((x) => matches(x, f));
        if (!u) return null;
        const before = { ...u };
        Object.assign(u, upd.$set);
        return before;
      }),
    },
    USERNAME_COLLATION: {},
  };
});
vi.mock('../models/SupportAction.js', () => ({ default: { create: async (a) => { db.actions.push(a); } } }));
vi.mock('../models/ModerationLog.js', () => ({ default: { create: async (l) => { db.modLogs.push(l); return { _id: 'log1', ...l }; } } }));
vi.mock('../models/Report.js', () => ({ default: {} }));
vi.mock('../models/NameChangeRequest.js', () => ({ default: {} }));
vi.mock('../models/Game.js', () => ({ default: {} }));
vi.mock('../models/DailyChallengeScore.js', () => ({ default: {} }));
vi.mock('../models/DailyLeaderboard.js', () => ({ default: {} }));
vi.mock('../api/dailyChallenge/results.js', () => ({ invalidateDailyPublicCache: () => {} }));
vi.mock('../serverUtils/bannedIdentities.js', () => ({ addBannedIdentity: async () => {}, removeBannedIdentity: async () => {} }));
vi.mock('../serverUtils/eloRefunds.js', () => ({ refundEloToOpponents: async () => null, refundEloForReportedGames: async () => null }));
vi.mock('../serverUtils/cacheBus.js', () => ({ syncedClearCache: (k) => db.cleared.push(k) }));

const KEY = 'test-support-key';

async function run(path, body, headers = {}) {
  const handler = (await import(path)).default;
  const res = { status: vi.fn().mockReturnThis(), json: vi.fn() };
  await handler({ method: 'POST', body, headers }, res);
  return { status: res.status.mock.calls[0]?.[0], body: res.json.mock.calls[0]?.[0] };
}
const restore = (body, key = KEY) => run('../api/support/restoreCountryStreak.js', body, key ? { 'x-support-key': key } : {});
const claim = (token) => run('../api/claimCountryStreak.js', { token });

beforeEach(() => {
  for (const k of Object.keys(db)) db[k].length = 0;
  db.users.push({ _id: 'u1', username: 'Jennifer', secret: 'sec-1', countryStreakRestore: null });
  db.users.push({ _id: 'm1', username: 'Mod', secret: 'mod-sec', staff: true });
  db.users.push({ _id: 'p1', username: 'Player', secret: 'p-sec' });
  process.env.SUPPORT_AGENT_KEY = KEY;
});

describe('restoreCountryStreak', () => {
  it('needs the support key', async () => {
    expect((await restore({ username: 'Jennifer', streak: 675 }, 'wrong')).status).toBe(401);
    expect(db.users[0].countryStreakRestore).toBeNull();
  });

  it('stores the streak, clears the login cache and logs it', async () => {
    const r = await restore({ username: 'jennifer', streak: 675 });
    expect(r).toEqual({ status: 200, body: { success: true, username: 'Jennifer', streak: 675, mode: 'classic' } });
    expect(db.users[0].countryStreakRestore).toBe(675);
    expect(db.users[0].countryStreakRestoreMode).toBe('classic');
    expect(db.cleared).toContain('userAuth_sec-1');
    expect(db.actions[0]).toMatchObject({ tool: 'restoreCountryStreak', accountId: 'u1', actor: 'manual' });
  });

  it('rejects bad input and unknown accounts', async () => {
    for (const streak of [0, -3, 2.5, '675', null, 100001]) {
      expect((await restore({ username: 'Jennifer', streak })).status).toBe(400);
    }
    expect((await restore({ username: { $ne: null }, streak: 5 })).status).toBe(400);
    expect((await restore({ username: 'nobody', streak: 5 })).status).toBe(404);
    expect((await restore({ username: 'Jennifer', streak: 5, mode: 'duels' })).status).toBe(400);
    expect((await restore({ username: 'Jennifer', streak: 5, mode: { $ne: null } })).status).toBe(400);
    expect(db.users[0].countryStreakRestore).toBeNull();
  });
});

describe('claimCountryStreak', () => {
  it('hands back the mode it was restored for', async () => {
    await restore({ username: 'Jennifer', streak: 40, mode: 'continent' });
    expect((await claim('sec-1')).body).toEqual({ streak: 40, mode: 'continent' });
  });

  it('reads a value saved before modes existed as classic', async () => {
    db.users[0].countryStreakRestore = 12;
    expect((await claim('sec-1')).body).toEqual({ streak: 12, mode: 'classic' });
  });

  it('hands the streak out once, then nothing', async () => {
    await restore({ username: 'Jennifer', streak: 675 });
    expect((await claim('sec-1')).body).toEqual({ streak: 675, mode: 'classic' });
    expect(db.users[0].countryStreakRestore).toBeNull();
    expect(db.users[0].countryStreakRestoreMode).toBeNull();
    expect((await claim('sec-1')).body).toEqual({ streak: null, mode: null });
  });

  it('gives nothing to a wrong or malformed token', async () => {
    await restore({ username: 'Jennifer', streak: 675 });
    expect((await claim('sec-2')).body).toEqual({ streak: null, mode: null });
    expect((await claim({ $ne: null })).status).toBe(400);
    expect(db.users[0].countryStreakRestore).toBe(675);
  });

  it('clears the login cache so the restore stops being advertised', async () => {
    await restore({ username: 'Jennifer', streak: 675 });
    db.cleared.length = 0;
    await claim('sec-1');
    expect(db.cleared).toEqual(['userAuth_sec-1']);
  });
});

describe('mod dashboard restore (takeAction)', () => {
  const act = (body) => run('../api/mod/takeAction.js', { action: 'restore_country_streak', targetUserId: 'u1', reason: 'Black screen ended it', streakMode: 'countryGuessr', ...body });

  it('lets staff restore, logs it, and the player can claim it once', async () => {
    const r = await act({ secret: 'mod-sec', streak: 675 });
    expect(r.status).toBe(200);
    expect(db.users[0].countryStreakRestore).toBe(675);
    expect(db.cleared).toContain('userAuth_sec-1');
    expect(db.modLogs[0]).toMatchObject({
      actionType: 'restore_country_streak',
      targetUser: { accountId: 'u1', username: 'Jennifer' },
      moderator: { accountId: 'm1', username: 'Mod' },
      notes: 'Country Guessr streak set to 675',
    });
    expect((await claim('sec-1')).body).toEqual({ streak: 675, mode: 'countryGuessr' });
    expect((await claim('sec-1')).body).toEqual({ streak: null, mode: null });
  });

  it('refuses non-staff and bad streaks', async () => {
    expect((await act({ secret: 'p-sec', streak: 675 })).status).toBe(403);
    expect((await act({ secret: 'mod-sec', streak: 0 })).status).toBe(400);
    expect((await act({ secret: 'mod-sec', streak: '675' })).status).toBe(400);
    expect((await act({ secret: 'mod-sec', streak: 675, streakMode: undefined })).status).toBe(400);
    expect((await act({ secret: 'mod-sec', streak: 675, streakMode: 'duels' })).status).toBe(400);
    expect(db.users[0].countryStreakRestore).toBeNull();
    expect(db.modLogs).toHaveLength(0);
  });
});
