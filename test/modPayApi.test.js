import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Mod pay endpoints and the Tremendous client. Real money: approve must never
// pay twice, and a retry must reuse the original order when the first result
// was unclear.

const db = vi.hoisted(() => ({ users: [], profiles: [], payouts: [], tickets: [], weeks: [], logs: [], settings: null }));

const lean = v => ({ lean: async () => (v ? structuredClone(v) : v) });
const matches = (doc, filter) => Object.entries(filter).every(([k, v]) => {
  const val = k.split('.').reduce((o, p) => o?.[p], doc);
  if (v && typeof v === 'object' && '$exists' in v) return (val !== undefined) === v.$exists;
  if (v && typeof v === 'object' && '$in' in v) return v.$in.map(String).includes(String(val));
  if (v && typeof v === 'object' && '$ne' in v) return String(val) !== String(v.$ne);
  if (v instanceof Date || val instanceof Date) return new Date(val).getTime() === new Date(v).getTime();
  return String(val) === String(v);
});
const applyUpdate = (doc, u) => {
  Object.assign(doc, u.$set || {});
  for (const k of Object.keys(u.$unset || {})) delete doc[k];
};
const uniqueClash = (coll, doc, fields) => fields.find(f => doc[f] !== undefined && coll.some(o => o !== doc && o[f] === doc[f]));

vi.mock('../models/User.js', () => ({
  default: {
    findOne: (f) => lean(db.users.find(u => matches(u, f))),
    findById: (id) => lean(db.users.find(u => u._id === String(id))),
    find: (f) => lean(db.users.filter(u => matches(u, f))),
  },
}));
vi.mock('../models/ModPaySettings.js', () => ({
  default: {
    updateOne: async (f, u) => {
      if (u.$setOnInsert) { if (!db.settings) db.settings = structuredClone(u.$setOnInsert); return {}; }
      if (f.pots && JSON.stringify(f.pots) !== JSON.stringify(db.settings.pots)) return { matchedCount: 0 };
      if (f.campaignId !== undefined && f.campaignId !== db.settings.campaignId) return { matchedCount: 0 };
      applyUpdate(db.settings, u); return { matchedCount: 1 };
    },
    findOne: () => lean(db.settings),
  },
}));
vi.mock('../models/ModPayProfile.js', () => ({
  default: {
    findOne: (f) => lean(db.profiles.find(p => matches(p, f))),
    find: (f) => lean(db.profiles.filter(p => matches(p, f))),
    updateOne: async (f, u, o = {}) => {
      let doc = db.profiles.find(p => matches(p, f));
      const before = doc ? { ...doc } : null;
      if (!doc) { if (!o.upsert) return { matchedCount: 0 }; doc = {}; db.profiles.push(doc); }
      applyUpdate(doc, u);
      const clash = uniqueClash(db.profiles, doc, ['userId', 'discordUsername', 'discordId']);
      if (clash) {
        if (before) { Object.keys(doc).forEach(k => delete doc[k]); Object.assign(doc, before); } else db.profiles.pop();
        throw Object.assign(new Error('E11000'), { code: 11000, keyPattern: { [clash]: 1 } }); // like the real driver
      }
      return { matchedCount: 1 };
    },
  },
}));
vi.mock('../models/ModerationLog.js', () => ({
  default: { find: ({ createdAt }) => lean(db.logs.filter(l => l.createdAt >= createdAt.$gte && l.createdAt < createdAt.$lt)) },
}));
vi.mock('../models/AppealTicket.js', () => ({
  default: {
    find: ({ receivedAt }) => lean(db.tickets.filter(t => t.receivedAt >= receivedAt.$gte && t.receivedAt < receivedAt.$lt)),
    create: async (doc) => {
      if (db.tickets.some(t => t.ticketId === doc.ticketId)) throw Object.assign(new Error('E11000'), { code: 11000 });
      db.tickets.push(structuredClone(doc));
    },
  },
}));
vi.mock('../models/ModPayout.js', () => ({
  default: {
    findById: (id) => lean(db.payouts.find(p => p._id === String(id))),
    findOne: (f) => ({ sort: () => lean([...db.payouts].sort((a, b) => b.month.localeCompare(a.month)).find(p => matches(p, f)) || null) }),
    find: (f) => {
      const rows = () => db.payouts.filter(p => matches(p, f));
      return { ...lean(rows()), sort: () => ({ ...lean(rows()), limit: () => lean(rows()) }) };
    },
    findOneAndUpdate: (f, u) => {
      const doc = db.payouts.find(p => matches(p, f));
      if (doc) applyUpdate(doc, u);
      return lean(doc || null);
    },
    updateOne: async (f, u) => {
      const doc = db.payouts.find(p => matches(p, f));
      if (u.$setOnInsert) {
        if (doc) return { upsertedCount: 0, matchedCount: 1 };
        db.payouts.push({ _id: 'p' + db.payouts.length, ...u.$setOnInsert });
        return { upsertedCount: 1, matchedCount: 0 };
      }
      if (doc) applyUpdate(doc, u);
      return { matchedCount: doc ? 1 : 0 };
    },
  },
}));
vi.mock('../models/ModPayWeek.js', () => {
  const rows = () => structuredClone(db.weeks);
  return { default: { find: () => ({ lean: async () => rows(), sort: () => ({ lean: async () => rows(), limit: () => ({ lean: async () => rows() }) }) }), findOne: () => lean(null) } };
});

const ADMIN_ID = 'a'.repeat(24), MOD_ID = 'b'.repeat(24), MOD2_ID = 'c'.repeat(24);
const ID = '507f1f77bcf86cd799439011';
const call = async (handler, body, headers = {}) => {
  const res = { status: vi.fn().mockReturnThis(), json: vi.fn() };
  await handler({ method: 'POST', body, headers }, res);
  return { status: res.status.mock.calls[0]?.[0], body: res.json.mock.calls[0]?.[0] };
};
const tremendousReply = (status, body) => vi.fn(async () => ({ status, json: async () => body }));
const live = () => vi.stubEnv('TREMENDOUS_API_KEY', 'PROD_key');

beforeEach(() => {
  vi.resetModules();
  db.users = [
    { _id: ADMIN_ID, username: 'owner', staff: true, admin: true, secret: 's-admin', email: 'owner@mail.com' },
    { _id: MOD_ID, username: 'modB', staff: true, secret: 's-mod', email: 'Bob@Mail.com' },
    { _id: MOD2_ID, username: 'modC', staff: true, secret: 's-mod2' },
    { _id: 'e'.repeat(24), username: 'player', staff: false, secret: 's-player' },
  ];
  db.profiles = []; db.payouts = []; db.tickets = []; db.weeks = []; db.logs = [];
  db.settings = { key: 'modpay', startWeek: new Date('2026-11-02'), pots: [{ from: new Date('2026-11-02'), dashboardCents: 2500, appealsCents: 2500 }], campaignId: 'CAMP1', botKey: 'bot-key' };
  vi.stubEnv('TREMENDOUS_API_KEY', 'sandbox');
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('appeal credits ingest', () => {
  const ok = { ticketId: '123456789', wgUsername: 'cheater', outcome: 'denied', credits: [{ discordId: '111111', discordUsername: 'Alice', share: 0.5 }, { discordId: '222222', discordUsername: 'bob', share: 0.5 }] };
  const post = async (body, key = 'bot-key') => call((await import('../api/mod/appealCredits.js')).default, body, { 'x-mod-pay-key': key });

  it('rejects a wrong or missing key', async () => {
    expect((await post(ok, 'nope')).status).toBe(401);
    expect((await post(ok, '')).status).toBe(401);
    expect(db.tickets).toEqual([]);
  });

  it('answers 503 while mod pay is off, so the bot keeps the ticket and retries', async () => {
    vi.stubEnv('TREMENDOUS_API_KEY', '');
    expect((await post(ok)).status).toBe(503);
    expect(db.tickets).toEqual([]);
  });

  it('stores shares as sixths and lowercases names', async () => {
    expect((await post(ok)).status).toBe(200);
    expect(db.tickets[0].credits).toEqual([{ discordId: '111111', discordUsername: 'alice', sixths: 3 }, { discordId: '222222', discordUsername: 'bob', sixths: 3 }]);
    expect(db.tickets[0].receivedAt).toBeInstanceOf(Date);
  });

  it('is write-once: a repeat post changes nothing', async () => {
    await post(ok);
    const again = await post({ ...ok, credits: [{ discordId: '999999', share: 1 }] });
    expect(again).toEqual({ status: 200, body: { ok: true, duplicate: true } });
    expect(db.tickets.length).toBe(1);
    expect(db.tickets[0].credits[0].discordId).toBe('111111');
  });

  it.each([
    ['more than 3 people', { credits: [1, 2, 3, 4].map(i => ({ discordId: '10000' + i, share: 0.25 })) }],
    ['unequal split', { credits: [{ discordId: '111111', share: 0.7 }, { discordId: '222222', share: 0.3 }] }],
    ['shares adding to 3', { credits: [{ discordId: '111111', share: 1 }, { discordId: '222222', share: 1 }] }],
    ['same person twice', { credits: [{ discordId: '111111', share: 0.5 }, { discordId: '111111', share: 0.5 }] }],
    ['credit on an unresolved ticket', { outcome: 'unresolved', credits: [{ discordId: '111111', share: 1 }] }],
    ['bad outcome', { outcome: 'won' }],
    ['bad ticket id', { ticketId: 'abc' }],
    ['bad discord id', { credits: [{ discordId: 'x', share: 1 }] }],
  ])('rejects %s', async (_, patch) => {
    expect((await post({ ...ok, ...patch })).status).toBe(400);
    expect(db.tickets).toEqual([]);
  });

  it('accepts a judged ticket with nobody credited', async () => {
    expect((await post({ ...ok, outcome: 'unresolved', credits: [] })).status).toBe(200);
  });

  it('pins the Discord id of a CONFIRMED linked mod on first sight only', async () => {
    db.profiles = [
      { userId: MOD_ID, discordUsername: 'alice', discordConfirmed: true },
      { userId: MOD2_ID, discordUsername: 'bob', discordId: '777777', discordConfirmed: true },
    ];
    await post(ok);
    expect(db.profiles[0].discordId).toBe('111111');
    expect(db.profiles[1].discordId).toBe('777777');
  });

  it('never pins an unconfirmed link', async () => {
    db.profiles = [{ userId: MOD_ID, discordUsername: 'alice', discordConfirmed: false }];
    await post(ok);
    expect(db.profiles[0].discordId).toBeUndefined();
  });
});

describe('earnings (mod self view + Discord link)', () => {
  const post = async (body) => call((await import('../api/mod/earnings.js')).default, body);

  it('is staff only', async () => {
    expect((await post({ secret: 's-player' })).status).toBe(403);
    expect((await post({ secret: 'nope' })).status).toBe(403);
    expect((await post({})).status).toBe(400);
  });

  it('reports mod pay off (hides the tab) when the key is empty', async () => {
    vi.stubEnv('TREMENDOUS_API_KEY', '');
    expect((await post({ secret: 's-mod' })).body).toEqual({ enabled: false });
    expect((await post({ secret: 's-mod', action: 'link', discordUsername: 'alice' })).body).toEqual({ enabled: false });
    expect(db.profiles).toEqual([]);
  });

  it('flags a mod whose account has no email', async () => {
    expect((await post({ secret: 's-mod' })).body.hasEmail).toBe(true);
    expect((await post({ secret: 's-mod2' })).body.hasEmail).toBe(false);
  });

  it('tells the client who is an admin', async () => {
    expect((await post({ secret: 's-admin' })).body.admin).toBe(true);
    expect((await post({ secret: 's-mod' })).body.admin).toBe(false);
    expect((await post({ secret: 's-mod', statusOnly: true })).body).toEqual({ enabled: true, admin: false });
  });

  it('keeps finalized weeks out of the estimate when a month rolls over', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-12-10T15:00Z'));
    db.weeks = [2, 9, 16, 23, 30].map((day, i) => ({
      weekKey: `2026-W${45 + i}`, start: new Date(Date.UTC(2026, 10, day)), rows: [], pots: db.settings.pots[0],
    }));
    db.payouts = [{ userId: MOD_ID, month: '2026-11', status: 'sent', cents: 700 }];
    const own = (await post({ secret: 's-mod' })).body;
    expect(own.estimates).toEqual([{ start: '2026-12-07T00:00:00.000Z', dashboardCents: 0, appealsCents: 0 }]);
    expect(own.months[1]).toMatchObject({ status: 'paid', cents: 700 });
    const payouts = (await import('../api/mod/payouts.js')).default;
    const overview = (await call(payouts, { secret: 's-admin', action: 'overview' })).body;
    expect(overview.month).toBe('2026-12');
    expect(overview.weeks[0]).toMatchObject({ inProgress: true, frozen: false, spentCents: 0 });
  });

  it('excludes future decisions and appeal receipts until they happen', async () => {
    const now = vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-11-02T12:00Z'));
    const later = new Date('2026-11-02T13:00Z');
    db.logs = [{ _id: 'log', actionType: 'ban_temporary', moderator: { accountId: MOD_ID }, createdAt: later }];
    db.profiles = [{ userId: MOD_ID, discordConfirmed: true, discordId: '111111' }];
    db.tickets = [{ receivedAt: later, credits: [{ discordId: '111111', sixths: 6 }] }];
    const estimate = async () => (await post({ secret: 's-mod' })).body.estimates[0];
    expect(await estimate()).toMatchObject({ dashboardCents: 0, appealsCents: 0 });
    now.mockReturnValue(later.getTime());
    const credited = await estimate();
    expect(credited).toMatchObject({ dashboardCents: 6, appealsCents: 200 });
    now.mockReturnValue(Date.parse('2026-11-08T23:59Z'));
    expect(await estimate()).toEqual(credited);
  });

  it('shows the same estimates in all views and keeps them out of payouts', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-11-09T12:00Z'));
    db.logs = [{ _id: 'log', actionType: 'ban_temporary', moderator: { accountId: MOD_ID }, createdAt: new Date('2026-11-09T01:00Z') }];
    db.profiles = [{ userId: MOD_ID, discordConfirmed: true, discordId: '111111' }];
    db.tickets = [{ receivedAt: new Date('2026-11-05'), credits: [{ discordId: '111111', sixths: 6 }] }];
    const own = (await post({ secret: 's-mod' })).body;
    expect(own.estimates).toEqual([
      { start: '2026-11-09T00:00:00.000Z', dashboardCents: 6, appealsCents: 0 },
      { start: '2026-11-02T00:00:00.000Z', dashboardCents: 0, appealsCents: 2000 },
    ]);
    expect(own.weeks).toEqual([]);
    expect(own.carriedCents).toBe(0);
    expect(own.months[0]).toMatchObject({ status: 'open', cents: null });
    expect((await post({ secret: 's-admin', asUserId: MOD_ID })).body.estimates).toEqual(own.estimates);
    expect((await post({ secret: 's-mod2' })).body.estimates.every(w => !w.dashboardCents && !w.appealsCents)).toBe(true);
    const payouts = (await import('../api/mod/payouts.js')).default;
    const overview = (await call(payouts, { secret: 's-admin', action: 'overview' })).body;
    expect(overview.weeks.map(w => w.spentCents)).toEqual([2000, 6]);
    expect(overview.payouts).toEqual([]);
    const detail = (await call(payouts, { secret: 's-admin', action: 'week', weekKey: '2026-W46' })).body;
    expect(detail.rows[0]).toMatchObject({ dashboardCents: 6, dashboardPoints: 1 });
    expect(db.weeks).toEqual([]);
    expect(db.payouts).toEqual([]);
  });

  it('links Discord, normalized, unconfirmed', async () => {
    const r = await post({ secret: 's-mod', action: 'link', discordUsername: ' @Alice.B ' });
    expect(r.status).toBe(200);
    expect(db.profiles[0]).toMatchObject({ userId: MOD_ID, discordUsername: 'alice.b', discordConfirmed: false });
  });

  it('refuses a Discord account another mod already linked', async () => {
    await post({ secret: 's-mod', action: 'link', discordUsername: 'alice' });
    const r = await post({ secret: 's-mod2', action: 'link', discordUsername: 'ALICE' });
    expect(r.status).toBe(409);
    expect(db.profiles.filter(p => p.discordUsername === 'alice').map(p => p.userId)).toEqual([MOD_ID]);
  });

  it.each([['display name with spaces', 'Alice B'], ['old #tag', 'alice#1234']])('rejects %s', async (_, name) => {
    expect((await post({ secret: 's-mod', action: 'link', discordUsername: name })).status).toBe(400);
  });

  it('changing the Discord name drops the pin AND the confirmation; saving the same name keeps both', async () => {
    db.profiles = [{ userId: MOD_ID, discordUsername: 'alice', discordId: '111111', discordConfirmed: true }];
    const same = await post({ secret: 's-mod', action: 'link', discordUsername: 'alice' });
    expect(db.profiles[0]).toMatchObject({ discordId: '111111', discordConfirmed: true });
    expect(same.body.profile.discordConfirmed).toBe(true);
    await post({ secret: 's-mod', action: 'link', discordUsername: 'alice2' });
    expect(db.profiles[0].discordId).toBeUndefined();
    expect(db.profiles[0].discordConfirmed).toBe(false);
  });

  it('two saves racing on the same mod\'s first upsert retry instead of blaming another mod', async () => {
    const Profile = (await import('../models/ModPayProfile.js')).default;
    const real = Profile.updateOne;
    let first = true;
    Profile.updateOne = async (...a) => {
      if (first) { first = false; db.profiles.push({ userId: MOD_ID }); throw Object.assign(new Error('E11000'), { code: 11000, keyPattern: { userId: 1 } }); }
      return real(...a);
    };
    const r = await post({ secret: 's-mod', action: 'link', discordUsername: 'alice' });
    Profile.updateOne = real;
    expect(r.status).toBe(200);
    expect(db.profiles).toEqual([expect.objectContaining({ userId: MOD_ID, discordUsername: 'alice' })]);
  });

  it('returns amounts only, never work counts, and each month\'s status', async () => {
    db.weeks = ['2026-11-02', '2026-11-09', '2026-11-16', '2026-11-23', '2026-11-30'].map((d, i) => ({
      weekKey: `2026-W${45 + i}`, start: new Date(d),
      rows: [{ userId: MOD_ID, dashboardCents: 60, appealsCents: 0, dashboardPoints: 4, appealSixths: 6 }],
    }));
    const r = await post({ secret: 's-mod' });
    expect(r.body.weeks[0]).toEqual({ weekKey: '2026-W45', start: '2026-11-02T00:00:00.000Z', dashboardCents: 60, appealsCents: 0 });
    expect(JSON.stringify(r.body)).not.toMatch(/Points|Sixths/);
    expect(r.body.months.find(m => m.month === '2026-11')).toMatchObject({ status: 'carried' }); // $3.00 < $5
    expect(r.body.carriedCents).toBe(300);
    expect(Array.isArray(r.body.notFinalWeekStarts)).toBe(true);

    db.payouts = [{ _id: 'p0', userId: MOD_ID, month: '2026-11', cents: 700, carriedCents: 200, status: 'sent', sandbox: true }];
    const sandbox = await post({ secret: 's-mod' });
    expect(sandbox.body.months.find(m => m.month === '2026-11')).toMatchObject({ status: 'paid', cents: 700, carriedInCents: 200 });
    live();
    const liveView = await post({ secret: 's-mod' });
    expect(liveView.body.months.find(m => m.month === '2026-11').status).toBe('waiting'); // sandbox send is not real money
  });

  it('shows an admin a mod\'s page exactly as the mod gets it', async () => {
    db.profiles = [{ userId: MOD_ID, discordUsername: 'alice', discordConfirmed: true }];
    db.weeks = [{ weekKey: '2026-W45', start: new Date('2026-11-02'), rows: [{ userId: MOD_ID, dashboardCents: 60, appealsCents: 40 }] }];
    const own = await post({ secret: 's-mod' });
    const seen = await post({ secret: 's-admin', asUserId: MOD_ID });
    expect(seen.status).toBe(200);
    expect(seen.body).toEqual({ ...own.body, viewingAs: { userId: MOD_ID, username: 'modB' } });
    expect(seen.body.admin).toBe(false);
    expect(seen.body.weeks[0]).toMatchObject({ dashboardCents: 60, appealsCents: 40 });
  });

  it('lets only an admin view as a mod', async () => {
    expect((await post({ secret: 's-mod', asUserId: MOD2_ID })).status).toBe(403);
    expect((await post({ secret: 's-mod', asUserId: MOD_ID })).status).toBe(403);
    expect((await post({ secret: 's-mod', action: 'mods' })).status).toBe(403);
  });

  it.each([['a player', 'e'.repeat(24)], ['another admin', ADMIN_ID], ['an unknown id', ID], ['a bad id', 'nope'], ['a query object', { $ne: null }], ['null', null]])(
    'refuses to view as %s', async (_, asUserId) => {
      expect((await post({ secret: 's-admin', asUserId })).status).toBe(404);
    });

  it('lists the mods an admin can view as: staff, not admins, by name', async () => {
    db.users.push({ _id: 'd'.repeat(24), username: 'Amod', staff: true, secret: 's-mod3' });
    const r = await post({ secret: 's-admin', action: 'mods' });
    expect(r.body).toEqual({ mods: [{ userId: 'd'.repeat(24), username: 'Amod' }, { userId: MOD_ID, username: 'modB' }, { userId: MOD2_ID, username: 'modC' }] });
  });

  it('never changes the viewed mod: link acts on the admin', async () => {
    const r = await post({ secret: 's-admin', action: 'link', asUserId: MOD_ID, discordUsername: 'owner1' });
    expect(r.status).toBe(200);
    expect(db.profiles.map(p => p.userId)).toEqual([ADMIN_ID]);
  });
});

describe('payouts approve', () => {
  const request = async (body, secret = 's-admin') => call((await import('../api/mod/payouts.js')).default, { secret, ...body });
  const snapshot = async () => (await request({ action: 'overview', month: '2026-11' })).body.payouts[0];
  const post = async (body, secret = 's-admin') => {
    if (secret === 's-admin' && ['approve', 'markFailed'].includes(body.action)) {
      return request({ confirmation: (await snapshot()).confirmation, ...body }, secret);
    }
    return request(body, secret);
  };
  const seed = (over = {}) => {
    db.weeks = [{ weekKey: '2026-W45', start: new Date('2026-11-02'), rows: [], pots: db.settings.pots[0] }];
    db.profiles = [{ userId: MOD_ID, discordUsername: 'bob', discordConfirmed: true }];
    db.payouts = [{ _id: ID, userId: MOD_ID, username: 'modB', month: '2026-11', cents: 1234, status: 'pending', attempt: 0, ...over }];
  };

  it('only admin: true can use it (staff is not enough)', async () => {
    seed();
    expect((await post({ action: 'approve', payoutId: ID }, 's-mod')).status).toBe(403);
    db.users[0].admin = false;
    expect((await request({ action: 'approve', payoutId: ID })).status).toBe(403);
  });

  it('is off (enabled: false) when the key is empty', async () => {
    vi.stubEnv('TREMENDOUS_API_KEY', '');
    expect((await post({ action: 'overview' })).body).toEqual({ enabled: false });
  });

  it('sandbox: marks sent without contacting Tremendous', async () => {
    seed();
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    expect((await post({ action: 'approve', payoutId: ID })).status).toBe(200);
    expect(fetch).not.toHaveBeenCalled();
    expect(db.payouts[0]).toMatchObject({ status: 'sent', sandbox: true, tremendousStatus: 'SANDBOX', email: 'bob@mail.com' });
    expect((await post({ action: 'approve', payoutId: ID })).status).toBe(409);
  });

  it('live: sends the exact amount to the account email with an external id and the campaign', async () => {
    live(); seed();
    const fetch = tremendousReply(200, { order: { id: 'ORD1', status: 'EXECUTED' } });
    vi.stubGlobal('fetch', fetch);
    expect((await post({ action: 'approve', payoutId: ID })).status).toBe(200);
    const [url, init] = fetch.mock.calls[0];
    expect(url).toBe('https://api.tremendous.com/api/v2/orders');
    expect(init.headers.Authorization).toBe('Bearer PROD_key');
    const sent = JSON.parse(init.body);
    expect(sent).toMatchObject({ external_id: `wgmodpay-${ID}-1`, payment: { funding_source_id: 'BALANCE' } });
    expect(sent.reward).toMatchObject({ campaign_id: 'CAMP1', value: { denomination: 12.34, currency_code: 'USD' }, delivery: { method: 'EMAIL' }, recipient: { email: 'bob@mail.com', name: 'modB' } });
    expect(db.payouts[0]).toMatchObject({ status: 'sent', sandbox: false, tremendousOrderId: 'ORD1' });
  });

  it('live needs a campaign; nothing is claimed without one', async () => {
    live(); seed();
    db.settings.campaignId = '';
    vi.stubGlobal('fetch', vi.fn());
    expect((await post({ action: 'approve', payoutId: ID })).status).toBe(400);
    expect(db.payouts[0]).toMatchObject({ status: 'pending', attempt: 0 });
  });

  it('needs an email on the mod\'s account', async () => {
    seed({ userId: MOD2_ID });
    expect((await post({ action: 'approve', payoutId: ID })).status).toBe(400);
    expect(db.payouts[0].status).toBe('pending');
  });

  it('two clicks at once send one order', async () => {
    live(); seed();
    let release;
    const fetch = vi.fn(() => new Promise(r => { release = () => r({ status: 200, json: async () => ({ order: { id: 'ORD', status: 'EXECUTED' } }) }); }));
    vi.stubGlobal('fetch', fetch);
    const first = post({ action: 'approve', payoutId: ID });
    await new Promise(r => setTimeout(r, 0));
    expect((await post({ action: 'approve', payoutId: ID })).status).toBe(409);
    release();
    expect((await first).status).toBe(200);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it.each(['pending', 'failed'])('requires the recipient shown at confirmation for a %s payout', async status => {
    live(); seed({ status });
    const fetch = tremendousReply(200, { order: { id: 'ORD', status: 'EXECUTED' } });
    vi.stubGlobal('fetch', fetch);
    const old = await snapshot();
    db.users[1].email = 'new@example.org';
    for (const confirmation of [old.confirmation, undefined]) {
      expect((await request({ action: 'approve', payoutId: ID, confirmation })).status).toBe(409);
    }
    expect(fetch).not.toHaveBeenCalled();
    expect(db.payouts[0]).toMatchObject({ status, attempt: 0 });
    expect((await post({ action: 'approve', payoutId: ID })).status).toBe(200);
    expect(JSON.parse(fetch.mock.calls[0][1].body).reward.recipient.email).toBe('new@example.org');
  });

  it('rejects stale approvals and resets even when a retry timed out on the same order id', async () => {
    live(); seed();
    const fetch = tremendousReply(504, {});
    vi.stubGlobal('fetch', fetch);
    await post({ action: 'approve', payoutId: ID });
    const { confirmation } = await snapshot();
    await post({ action: 'approve', payoutId: ID });
    expect(db.payouts[0]).toMatchObject({ status: 'unknown', attempt: 1 });
    for (const action of ['markFailed', 'approve']) {
      expect((await request({ action, payoutId: ID, confirmation })).status).toBe(409);
    }
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(db.payouts[0].status).toBe('unknown');
  });

  it('timeout -> unknown; the retry reuses the SAME id, email and campaign even if they changed', async () => {
    live(); seed();
    vi.stubGlobal('fetch', vi.fn(async () => { throw Object.assign(new Error('t'), { name: 'TimeoutError' }); }));
    await post({ action: 'approve', payoutId: ID });
    expect(db.payouts[0]).toMatchObject({ status: 'unknown', externalId: `wgmodpay-${ID}-1`, email: 'bob@mail.com', campaignId: 'CAMP1' });

    db.users[1].email = 'changed@mail.com';
    db.settings.campaignId = 'CAMP2';
    const fetch = tremendousReply(201, { order: { id: 'ORD1', status: 'EXECUTED' } });
    vi.stubGlobal('fetch', fetch);
    expect((await post({ action: 'approve', payoutId: ID })).status).toBe(200);
    const sent = JSON.parse(fetch.mock.calls[0][1].body);
    expect(sent.external_id).toBe(`wgmodpay-${ID}-1`);
    expect(sent.reward.recipient.email).toBe('bob@mail.com');
    expect(sent.reward.campaign_id).toBe('CAMP1');
    expect(db.payouts[0]).toMatchObject({ status: 'sent', attempt: 1 });
  });

  it('an unclear payout cannot be settled in sandbox (it may be real money)', async () => {
    seed({ status: 'unknown', attempt: 1, email: 'bob@mail.com', externalId: `wgmodpay-${ID}-1` });
    expect((await post({ action: 'approve', payoutId: ID })).status).toBe(409);
    expect(db.payouts[0].status).toBe('unknown');
  });

  it('5xx, 409, 429 and 202 are unknown (order may exist)', async () => {
    live();
    for (const code of [500, 502, 409, 429, 202]) {
      seed();
      vi.stubGlobal('fetch', tremendousReply(code, { errors: { message: 'x' } }));
      await post({ action: 'approve', payoutId: ID });
      expect(db.payouts[0].status, String(code)).toBe('unknown');
    }
  });

  it('a clear refusal -> failed; the retry uses a NEW external id and the current email', async () => {
    live(); seed();
    vi.stubGlobal('fetch', tremendousReply(402, { errors: { message: 'Not enough funds' } }));
    await post({ action: 'approve', payoutId: ID });
    expect(db.payouts[0]).toMatchObject({ status: 'failed', error: 'Not enough funds' });

    db.users[1].email = 'fixed@mail.com';
    const fetch = tremendousReply(200, { order: { id: 'ORD2', status: 'EXECUTED' } });
    vi.stubGlobal('fetch', fetch);
    await post({ action: 'approve', payoutId: ID });
    const sent = JSON.parse(fetch.mock.calls[0][1].body);
    expect(sent.external_id).toBe(`wgmodpay-${ID}-2`);
    expect(sent.reward.recipient.email).toBe('fixed@mail.com');
  });

  it('a refusal while retrying an UNCLEAR order stays unclear (no second order)', async () => {
    live();
    seed({ status: 'unknown', attempt: 1, email: 'bob@mail.com', externalId: `wgmodpay-${ID}-1`, campaignId: 'CAMP1' });
    for (const code of [401, 402, 422]) {
      vi.stubGlobal('fetch', tremendousReply(code, { errors: { message: 'nope' } }));
      await post({ action: 'approve', payoutId: ID });
      expect(db.payouts[0], String(code)).toMatchObject({ status: 'unknown', attempt: 1, externalId: `wgmodpay-${ID}-1` });
    }
    vi.stubGlobal('fetch', tremendousReply(201, { order: { id: 'ORD1', status: 'CANCELED' } }));
    await post({ action: 'approve', payoutId: ID });
    expect(db.payouts[0].status).toBe('failed');
  });

  it('markFailed also frees a stuck send (over 10 min), never a fresh one', async () => {
    live();
    vi.stubGlobal('fetch', tremendousReply(404, { errors: { message: 'Order not found' } }));
    seed({ status: 'sending', attempt: 1, externalId: `wgmodpay-${ID}-1`, approvedAt: new Date() });
    expect((await post({ action: 'markFailed', payoutId: ID })).status).toBe(409);
    db.payouts[0].approvedAt = new Date(Date.now() - 11 * 60e3);
    expect((await post({ action: 'markFailed', payoutId: ID })).status).toBe(200);
    expect(db.payouts[0].status).toBe('failed');
  });

  it('an unclear retry still works after the campaign was cleared (it reuses its own)', async () => {
    live();
    seed({ status: 'unknown', attempt: 1, email: 'bob@mail.com', externalId: `wgmodpay-${ID}-1`, campaignId: 'CAMP1' });
    db.settings.campaignId = '';
    const fetch = tremendousReply(201, { order: { id: 'ORD1', status: 'EXECUTED' } });
    vi.stubGlobal('fetch', fetch);
    expect((await post({ action: 'approve', payoutId: ID })).status).toBe(200);
    expect(JSON.parse(fetch.mock.calls[0][1].body).reward.campaign_id).toBe('CAMP1');
  });

  it('a missing order keeps its id even after a manual reset and a changed recipient', async () => {
    live();
    seed({ status: 'unknown', attempt: 1, email: 'bob@mail.com', externalId: `wgmodpay-${ID}-1` });
    const lookup = tremendousReply(404, { errors: { message: 'Order not found' } });
    vi.stubGlobal('fetch', lookup);
    expect((await post({ action: 'markFailed', payoutId: ID }, 's-mod')).status).toBe(403);
    expect((await post({ action: 'markFailed', payoutId: ID })).status).toBe(200);
    expect(lookup.mock.calls[0][0]).toBe(`https://api.tremendous.com/api/v2/orders/wgmodpay-${ID}-1`);
    expect((await post({ action: 'markFailed', payoutId: ID })).status).toBe(409);
    db.users[1].email = 'fixed@example.org';
    const fetch = tremendousReply(409, { errors: { message: 'Existing order' } });
    vi.stubGlobal('fetch', fetch);
    await post({ action: 'approve', payoutId: ID });
    expect(JSON.parse(fetch.mock.calls[0][1].body)).toMatchObject({
      external_id: `wgmodpay-${ID}-1`, reward: { recipient: { email: 'fixed@example.org' } },
    });
    expect(db.payouts[0].status).toBe('unknown');
  });

  it.each([
    [200, { order: { id: 'ORD', external_id: 'original', status: 'EXECUTED' } }],
    [200, { order: { id: 'ORD', external_id: 'original', status: 'PENDING APPROVAL' } }],
    [200, { order: { id: 'ORD', external_id: 'unrelated', status: 'FAILED' } }],
    [404, null], [500, {}], [401, {}],
  ])('blocks a reset for an existing order or inconclusive lookup (%s, %j)', async (code, body) => {
    live(); seed({ status: 'unknown', attempt: 1, email: 'bob@mail.com', externalId: 'original' });
    vi.stubGlobal('fetch', tremendousReply(code, body));
    expect((await post({ action: 'markFailed', payoutId: ID })).status).toBeGreaterThanOrEqual(400);
    expect(db.payouts[0].status).toBe('unknown');
  });

  it('allows a new id only for a confirmed dead order and rejects a reset from an older tab', async () => {
    live(); seed({ status: 'unknown', attempt: 1, email: 'bob@mail.com', externalId: 'original' });
    const { confirmation } = await snapshot();
    vi.stubGlobal('fetch', tremendousReply(200, { order: { id: 'ORD', external_id: 'original', status: 'CANCELED' } }));
    expect((await post({ action: 'markFailed', payoutId: ID })).status).toBe(200);
    const send = tremendousReply(504, {});
    vi.stubGlobal('fetch', send);
    await post({ action: 'approve', payoutId: ID });
    expect(JSON.parse(send.mock.calls[0][1].body).external_id).toBe(`wgmodpay-${ID}-2`);
    expect((await request({ action: 'markFailed', payoutId: ID, confirmation })).status).toBe(409);
    expect(db.payouts[0]).toMatchObject({ status: 'unknown', attempt: 2 });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('does not clear a new claim that timed out while checking the previous one', async () => {
    live(); seed({ status: 'unknown', attempt: 1, email: 'bob@mail.com', externalId: 'original', approvedAt: new Date(0) });
    vi.stubGlobal('fetch', vi.fn(async () => {
      db.payouts[0].approvedAt = new Date(1000);
      return { status: 404, json: async () => ({ errors: { message: 'Order not found' } }) };
    }));
    expect((await post({ action: 'markFailed', payoutId: ID })).status).toBe(409);
    expect(db.payouts[0].status).toBe('unknown');
  });

  it.each(['sandbox', 'TEST_mock'])('a %s send can be sent again for real once live, and only once', async key => {
    vi.stubEnv('TREMENDOUS_API_KEY', key);
    vi.stubGlobal('fetch', tremendousReply(200, { order: { id: 'TEST1', status: 'EXECUTED' } }));
    seed();
    await post({ action: 'approve', payoutId: ID });
    expect(db.payouts[0]).toMatchObject({ status: 'sent', sandbox: true });
    expect(globalThis.fetch).not.toHaveBeenCalled();
    live();
    const fetch = tremendousReply(200, { order: { id: 'LIVE1', status: 'EXECUTED' } });
    vi.stubGlobal('fetch', fetch);
    expect((await post({ action: 'approve', payoutId: ID })).status).toBe(200);
    expect(JSON.parse(fetch.mock.calls[0][1].body).external_id).toBe(`wgmodpay-${ID}-2`);
    expect(db.payouts[0]).toMatchObject({ status: 'sent', sandbox: false, tremendousOrderId: 'LIVE1' });
    expect((await post({ action: 'approve', payoutId: ID })).status).toBe(409);
  });

  it('refresh: a held order later canceled in Tremendous becomes failed', async () => {
    live();
    seed({ status: 'sent', tremendousOrderId: 'ORD1', tremendousStatus: 'PENDING APPROVAL' });
    vi.stubGlobal('fetch', tremendousReply(200, { order: { id: 'ORD1', status: 'PENDING APPROVAL' } }));
    await post({ action: 'refresh', payoutId: ID });
    expect(db.payouts[0].status).toBe('sent');
    vi.stubGlobal('fetch', tremendousReply(200, { order: { id: 'ORD1', status: 'CANCELED' } }));
    await post({ action: 'refresh', payoutId: ID });
    expect(db.payouts[0]).toMatchObject({ status: 'failed', tremendousStatus: 'CANCELED' });
  });

  it('a late real "sent" overrides a failure written in between', async () => {
    live(); seed();
    let release;
    vi.stubGlobal('fetch', vi.fn(() => new Promise(r => { release = () => r({ status: 200, json: async () => ({ order: { id: 'ORD', status: 'EXECUTED' } }) }); })));
    const pending = post({ action: 'approve', payoutId: ID });
    await new Promise(r => setTimeout(r, 0));
    db.payouts[0].status = 'failed';
    release();
    await pending;
    expect(db.payouts[0]).toMatchObject({ status: 'sent', tremendousOrderId: 'ORD' });
  });

  it('a fresh "sending" is blocked; a stale one retries with the same id', async () => {
    live();
    seed({ status: 'sending', attempt: 1, email: 'bob@mail.com', externalId: `wgmodpay-${ID}-1`, campaignId: 'CAMP1', approvedAt: new Date() });
    const fetch = tremendousReply(201, { order: { id: 'ORD1', status: 'EXECUTED' } });
    vi.stubGlobal('fetch', fetch);
    expect((await post({ action: 'approve', payoutId: ID })).status).toBe(409);
    db.payouts[0].approvedAt = new Date(Date.now() - 11 * 60e3);
    expect((await post({ action: 'approve', payoutId: ID })).status).toBe(200);
    expect(JSON.parse(fetch.mock.calls[0][1].body).external_id).toBe(`wgmodpay-${ID}-1`);
  });

  it('an order Tremendous reports as FAILED, or a 200 without an order id', async () => {
    live(); seed();
    vi.stubGlobal('fetch', tremendousReply(200, { order: { id: 'ORD', status: 'FAILED' } }));
    await post({ action: 'approve', payoutId: ID });
    expect(db.payouts[0].status).toBe('failed');
    seed();
    vi.stubGlobal('fetch', tremendousReply(200, {}));
    await post({ action: 'approve', payoutId: ID });
    expect(db.payouts[0].status).toBe('unknown');
  });
});

describe('settings and Discord links (admin)', () => {
  const post = async (body, secret = 's-admin') => call((await import('../api/mod/payouts.js')).default, { secret, ...body });

  it('applies saved amounts this week even when they match a scheduled change', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-11-09T12:00Z'));
    const previous = structuredClone(db.settings.pots[0]);
    const amounts = { dashboardCents: 2000, appealsCents: 2000 };
    db.settings.pots.push({ from: new Date('2026-11-16'), ...amounts });
    db.logs = [{ _id: 'log', actionType: 'ban_temporary', moderator: { accountId: MOD_ID }, createdAt: new Date('2026-11-09T01:00Z') }];
    const snapshot = (await post({ action: 'overview' })).body.settings;
    const r = await post({ action: 'settings', previous: snapshot, ...amounts, campaignId: 'CAMP9' });
    expect(r.status).toBe(200);
    expect(db.settings.campaignId).toBe('CAMP9');
    const from = new Date('2026-11-09');
    expect(db.settings.pots).toEqual([previous, { from, ...amounts }]);
    const overview = (await post({ action: 'overview' })).body;
    expect(overview.settings).toMatchObject({ appliesThisWeek: true, current: amounts, next: amounts });
    expect(overview.weeks.map(w => w.potCents)).toEqual([5000, 4000]);
    const current = (await post({ action: 'week', weekKey: '2026-W46' })).body;
    expect(current.pots).toEqual(amounts);
    expect(current.rows[0].dashboardCents).toBe(5);

    await post({ action: 'settings', previous: overview.settings, dashboardCents: 3000, appealsCents: 1000, campaignId: 'CAMP9' });
    expect(db.settings.pots).toEqual([previous, { from, dashboardCents: 3000, appealsCents: 1000 }]);
    expect(db.weeks).toEqual([]);
    expect(db.payouts).toEqual([]);
  });

  it('rejects saves from old dashboards that promise changes start next Monday', async () => {
    const before = structuredClone(db.settings);
    const r = await post({ action: 'settings', dashboardCents: 2000, appealsCents: 2000, campaignId: 'CAMP9' });
    expect(r.status).toBe(409);
    expect(r.body.message).toMatch(/reload/i);
    expect(db.settings).toEqual(before);
  });

  it('does not let a stale campaign edit revert a newer change to the current pools', async () => {
    const previous = (await post({ action: 'overview' })).body.settings;
    const amounts = { dashboardCents: 2000, appealsCents: 2000 };
    expect((await post({ action: 'settings', previous, ...amounts, campaignId: 'CAMP1' })).status).toBe(200);
    const stale = await post({ action: 'settings', previous, ...previous.current, campaignId: 'CAMP2' });
    expect(stale.status).toBe(409);
    expect((await post({ action: 'overview' })).body.settings).toMatchObject({ current: amounts, campaignId: 'CAMP1' });
  });

  it('rejects a form left open across the UTC Monday rollover', async () => {
    const now = vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-11-08T23:59:59Z'));
    const previous = (await post({ action: 'overview' })).body.settings;
    now.mockReturnValue(Date.parse('2026-11-09T00:00:00Z'));
    const stale = await post({ action: 'settings', previous, dashboardCents: 2000, appealsCents: 2000, campaignId: 'CAMP1' });
    expect(stale.status).toBe(409);
    expect(db.settings.pots).toHaveLength(1);
  });

  it('rejects bad amounts and campaign ids, and mods cannot change settings', async () => {
    expect((await post({ action: 'settings', dashboardCents: -1, appealsCents: 0 })).status).toBe(400);
    expect((await post({ action: 'settings', dashboardCents: 12.5, appealsCents: 0 })).status).toBe(400);
    expect((await post({ action: 'settings', dashboardCents: 100001, appealsCents: 0 })).status).toBe(400);
    expect((await post({ action: 'settings', dashboardCents: 100, appealsCents: 0, campaignId: 'bad id!' })).status).toBe(400);
    expect((await post({ action: 'settings', dashboardCents: 100, appealsCents: 0 }, 's-mod')).status).toBe(403);
    // garbage from the form must never become a $0 pot
    expect((await post({ action: 'settings', dashboardCents: null, appealsCents: 0 })).status).toBe(400);
    expect((await post({ action: 'settings', dashboardCents: '2500', appealsCents: 0 })).status).toBe(400);
    expect((await post({ action: 'settings', appealsCents: 0 })).status).toBe(400);
    expect(db.settings.pots.length).toBe(1);
  });

  it('only an admin can confirm or remove a link, and confirm needs an existing link', async () => {
    db.profiles = [{ userId: MOD_ID, discordUsername: 'alice', discordConfirmed: false }];
    expect((await post({ action: 'confirmLink', userId: MOD_ID, discordUsername: 'alice' }, 's-mod')).status).toBe(403);
    expect((await post({ action: 'confirmLink', userId: MOD2_ID, discordUsername: 'alice' })).status).toBe(409);
    expect((await post({ action: 'confirmLink', userId: MOD_ID })).status).toBe(400);
    expect((await post({ action: 'confirmLink', userId: MOD_ID, discordUsername: 'alice' })).status).toBe(200);
    expect(db.profiles[0].discordConfirmed).toBe(true);
    expect((await post({ action: 'unlink', userId: MOD_ID })).status).toBe(200);
    expect(db.profiles[0].discordUsername).toBeUndefined();
    expect(db.profiles[0].discordConfirmed).toBe(false);
  });

  it('confirm applies only to the name the admin saw (the mod may have switched it since)', async () => {
    db.profiles = [{ userId: MOD_ID, discordUsername: 'helper_x', discordConfirmed: false }]; // was m_real when the admin loaded
    expect((await post({ action: 'confirmLink', userId: MOD_ID, discordUsername: 'm_real' })).status).toBe(409);
    expect(db.profiles[0].discordConfirmed).toBe(false);
  });

  it('a removed Discord name can then be linked by its real owner', async () => {
    db.profiles = [{ userId: MOD_ID, discordUsername: 'alice', discordConfirmed: false }];
    const link = async (secret) => call((await import('../api/mod/earnings.js')).default, { secret, action: 'link', discordUsername: 'alice' });
    expect((await link('s-mod2')).status).toBe(409);
    await post({ action: 'unlink', userId: MOD_ID });
    expect((await link('s-mod2')).status).toBe(200);
  });

  it('overview opens on the newest month with an unsent payout and flags stuck sends', async () => {
    db.weeks = ['2026-10-05', '2026-11-02', '2026-12-07'].map((d, i) => ({ weekKey: 'k' + i, start: new Date(d), pots: { dashboardCents: 1, appealsCents: 1 }, rows: [] }));
    db.payouts = [
      { _id: 'a1', userId: MOD_ID, username: 'modB', month: '2026-10', cents: 900, status: 'pending', attempt: 0 },
      { _id: 'a2', userId: MOD_ID, username: 'modB', month: '2026-11', cents: 900, status: 'sent', attempt: 1 },
    ];
    expect((await post({ action: 'overview' })).body.month).toBe('2026-10');
    db.payouts[0].status = 'sending'; db.payouts[0].approvedAt = new Date(Date.now() - 11 * 60e3);
    const r = await post({ action: 'overview' });
    expect(r.body.payouts[0].stale).toBe(true);
    db.payouts[0].approvedAt = new Date();
    expect((await post({ action: 'overview' })).body.payouts[0].stale).toBe(false);
  });

  it('overview shows pots, carried balances and the account email, and never the bot key', async () => {
    db.weeks = ['2026-11-02', '2026-11-09', '2026-11-16', '2026-11-23', '2026-11-30'].map((d, i) => ({
      weekKey: `2026-W${45 + i}`, start: new Date(d), pots: { dashboardCents: 2500, appealsCents: 2500 },
      rows: [{ userId: MOD2_ID, username: 'modC', dashboardCents: 50, appealsCents: 0 }],
    }));
    db.payouts = [{ _id: ID, userId: MOD_ID, username: 'modB', month: '2026-11', cents: 900, status: 'pending', attempt: 0 }];
    const r = await post({ action: 'overview', month: '2026-11' });
    expect(r.body.settings).toMatchObject({ campaignId: 'CAMP1', current: { dashboardCents: 2500, appealsCents: 2500 } });
    expect(JSON.stringify(r.body)).not.toContain('bot-key');
    expect(r.body.mode).toBe('sandbox');
    expect(r.body.payouts[0]).toMatchObject({ username: 'modB', email: 'Bob@Mail.com' });
    db.payouts[0] = { ...db.payouts[0], status: 'sent', email: 'old@mail.com' };
    expect((await post({ action: 'overview', month: '2026-11' })).body.payouts[0].email).toBe('old@mail.com'); // where the money went
    expect(r.body.carried).toEqual([{ userId: MOD2_ID, username: 'modC', cents: 250 }]);
  });
});
