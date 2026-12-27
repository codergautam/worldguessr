import { createHash } from 'crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({ users: [], keys: [], challenges: [], sessions: [], n: 0 }));

vi.mock('../models/User.js', () => ({
  default: { findOne: ({ secret }) => ({ lean: async () => db.users.find(u => u.secret === secret) || null }) },
}));
vi.mock('../models/ModAuthenticator.js', () => ({
  ModAuthenticator: {
    exists: async ({ userId, type }) => db.keys.find(k => k.userId === userId && k.type === type) || null,
    deleteOne: async ({ _id }) => { db.keys = db.keys.filter(k => k._id !== _id); },
    findOne: ({ userId, type }) => ({ lean: async () => db.keys.find(k => k.userId === userId && k.type === type) || null }),
    create: async (row) => {
      if (db.keys.some(k => k.credentialId === row.credentialId || (k.userId === row.userId && k.slot === row.slot))) throw Object.assign(new Error('E11000'), { code: 11000 });
      const app = { _id: String(++db.n), tries: 0, triesResetAt: new Date(0), ...row };
      db.keys.push(app);
      return app;
    },
    updateOne: async ({ _id, ...f }, { $set, $inc }) => {
      const k = db.keys.find(k => k._id === _id);
      const hit = Object.entries(f).every(([n, c]) => ('$lt' in c ? k[n] < c.$lt : k[n] <= c.$lte));
      if (hit) { Object.assign(k, $set); if ($inc) k.tries += $inc.tries; }
      return { modifiedCount: hit ? 1 : 0 };
    },
  },
  ModChallenge: {
    create: async (row) => { const r = { _id: String(++db.n).padStart(24, '0'), ...row }; db.challenges.push(r); return r; },
    findOne: (f) => ({ lean: async () => db.challenges.find(c => c._id === f._id && c.userId === f.userId && c.type === f.type && c.expiresAt > f.expiresAt.$gt) || null }),
    deleteOne: async ({ _id }) => { db.challenges = db.challenges.filter(c => c._id !== _id); },
  },
  ModSession: {
    deleteMany: async ({ userId }) => { db.sessions = db.sessions.filter(s => s.userId !== userId); },
    create: async (row) => { db.sessions.push(row); },
    findOne: (f) => ({ lean: async () => db.sessions.find(s => s.tokenHash === f.tokenHash && s.userId === f.userId && s.appId === f.appId && s.expiresAt > f.expiresAt.$gt) || null }),
    updateOne: async ({ tokenHash }, { $set }) => { Object.assign(db.sessions.find(s => s.tokenHash === tokenHash), $set); },
  },
}));

const { default: handler } = await import('../api/mod/twoFactor.js');
const { requireModSession } = await import('../serverUtils/modSession.js');
const { matchTotp, newTotpSecret, totpCode } = await import('../serverUtils/totp.js');

const { qrSvgPath } = await import('../shared/qr/qrCode.js');

const ORIGIN = 'https://www.worldguessr.com';
const makeRes = () => ({ code: 200, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } });
const call = async (body, { token, origin = ORIGIN } = {}) => {
  const res = makeRes();
  await handler({ method: 'POST', body: { secret: 's-mod', ...body }, headers: { origin, 'x-mod-session': token } }, res);
  return res;
};
const gate = async (path, { secret = 's-mod', token } = {}) => {
  const res = makeRes(); const next = vi.fn();
  await requireModSession({ path, body: { secret }, headers: { 'x-mod-session': token } }, res, next);
  return next.mock.calls.length ? 'open' : res.code;
};

const now = () => Math.floor(Date.now() / 30000);
const addApp = async () => {
  const { body } = await call({ action: 'appSetup' });
  const res = await call({ action: 'appAdd', challengeId: body.challengeId, code: totpCode(body.secret, now()) });
  return { secret: body.secret, uri: body.uri, res };
};

beforeEach(() => {
  Object.assign(db, { users: [{ _id: 'u1', username: 'mod', secret: 's-mod', staff: true }, { _id: 'u2', secret: 's-mod2', staff: true }, { _id: 'u3', secret: 's-player' }], keys: [], challenges: [], sessions: [] });
  vi.spyOn(console, 'log').mockImplementation(() => {});
});

describe('gate', () => {
  it('opens with just the login for a mod without 2FA, and never for a player', async () => {
    expect(await gate('/takeAction')).toBe('open');
    expect(await gate('/takeAction', { secret: 's-player' })).toBe(403);
    await addApp();
    expect(await gate('/takeAction')).toBe(401);
    expect(await gate('/takeAction', { secret: 's-mod2' })).toBe('open'); // someone else's 2FA
  });

  it('can be turned off, but only from an unlocked dashboard', async () => {
    const { token } = (await addApp()).res.body;
    expect((await call({ action: 'turnOff' })).code).toBe(401);
    expect(await gate('/takeAction')).toBe(401);
    expect((await call({ action: 'turnOff' }, { token })).code).toBe(200);
    expect(db.sessions).toHaveLength(0);
    expect(await gate('/takeAction')).toBe('open');
  });

  it('with 2FA on, blocks the login on its own, and leaves only the two open paths', async () => {
    await addApp();
    expect(await gate('/takeAction')).toBe(401);
    expect(await gate('/someFutureRoute')).toBe(401);
    expect(await gate('/takeAction', { token: 'made-up' })).toBe(401);
    expect(await gate('/takeAction', { secret: 's-player' })).toBe(403);
    expect(await gate('/takeAction', { secret: { $ne: null } })).toBe(403);
    expect(await gate('/twoFactor')).toBe('open');
    expect(await gate('/passkey')).toBe(401);
    expect(await gate('/appealCredits')).toBe('open');
  });

  it('opens with a session, for its own user, until it expires', async () => {
    const { token } = (await addApp()).res.body;
    db.keys.push({ _id: 'other', userId: 'u2', type: 'app', slot: 0, credentialId: 'app:u2' });
    expect(await gate('/takeAction', { token })).toBe('open');
    expect(await gate('/takeAction', { token, secret: 's-mod2' })).toBe(401);
    db.sessions[0].expiresAt = new Date(Date.now() - 1);
    expect(await gate('/takeAction', { token })).toBe(401);
  });

  it('stays open while it is used, and runs out after 30 days away', async () => {
    const DAY = 24 * 60 * 60 * 1000;
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      const { token } = (await addApp()).res.body;
      for (let i = 0; i < 4; i++) {
        vi.setSystemTime(Date.now() + 20 * DAY);
        expect(await gate('/takeAction', { token })).toBe('open');
      }
      vi.setSystemTime(Date.now() + 31 * DAY);
      expect(await gate('/takeAction', { token })).toBe(401);
    } finally { vi.useRealTimers(); }
  });
});

describe('existing accounts', () => {
  beforeEach(() => {
    db.keys.push({ _id: 'old', userId: 'u1', type: 'passkey', slot: 0, credentialId: 'retired' });
  });

  it('ignores old keys with or without a type and lets the mod add an app', async () => {
    db.keys.push({ userId: 'u1', slot: 1, credentialId: 'untyped' });
    expect(await gate('/takeAction')).toBe('open');
    expect((await call({ action: 'status' })).body).toEqual({ enrolled: false, verified: true });
    const { res } = await addApp();
    expect(res.code).toBe(200);
    expect(await gate('/takeAction')).toBe(401);
    expect(await gate('/takeAction', { token: res.body.token })).toBe('open');
  });

  it('requires the existing app even with an old key and a previously unlocked session', async () => {
    const secret = newTotpSecret();
    db.keys.push({ _id: 'app', userId: 'u1', type: 'app', slot: 1, credentialId: 'app:u1', totpSecret: secret, counter: 0, tries: 0, triesResetAt: new Date(0) });
    const token = 'previous';
    db.sessions.push({ tokenHash: createHash('sha256').update(token).digest('hex'), userId: 'u1', expiresAt: new Date(Date.now() + 60000) });
    expect((await call({ action: 'status' }, { token })).body).toEqual({ enrolled: true, verified: false });
    expect(await gate('/takeAction', { token })).toBe(401);
    expect((await call({ action: 'turnOff' }, { token })).code).toBe(401);
    const ok = await call({ action: 'appLogin', code: totpCode(secret, now()) });
    expect(ok.code).toBe(200);
    expect(await gate('/takeAction', { token: ok.body.token })).toBe('open');
  });

  it('rejects all former key actions', async () => {
    for (const action of ['registerOptions', 'register', 'loginOptions', 'login']) {
      expect((await call({ action })).code).toBe(400);
    }
    expect(db.challenges).toHaveLength(0);
    expect(db.sessions).toHaveLength(0);
  });

  it('rejects another site and non-staff', async () => {
    expect((await call({ action: 'status' }, { origin: 'https://evil.example' })).code).toBe(403);
    expect((await call({ action: 'status', secret: 's-player' })).code).toBe(403);
  });
});

describe('authenticator app', () => {
  const T0 = 1_800_000_000_000;
  beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'], now: T0 }); vi.spyOn(console, 'warn').mockImplementation(() => {}); });
  afterEach(() => vi.useRealTimers());
  const wrong = secret => ['000000', '111111', '222222', '333333'].find(c => matchTotp(secret, c) === null);

  it('makes the codes from RFC 6238', () => {
    const secret = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ'; // "12345678901234567890"
    for (const [seconds, code] of [[59, '287082'], [1111111109, '081804'], [1234567890, '005924'], [2000000000, '279037'], [20000000000, '353130']]) {
      expect(totpCode(secret, Math.floor(seconds / 30))).toBe(code);
    }
    expect(newTotpSecret()).toMatch(/^[A-Z2-7]{32}$/);
  });

  it('fits the setup QR code for the longest username', async () => {
    db.users[0].username = 'W'.repeat(30); // the limit for older accounts
    const { body } = await call({ action: 'appSetup' });
    expect(qrSvgPath(body.uri)).not.toBeNull();
  });

  it('is saved only after a right code, then unlocks once per code', async () => {
    const { body } = await call({ action: 'appSetup' });
    expect(body.uri).toContain(`secret=${body.secret}`);
    expect((await call({ action: 'appAdd', challengeId: body.challengeId, code: wrong(body.secret) })).code).toBe(400);
    expect(db.keys).toHaveLength(0);
    const added = await call({ action: 'appAdd', challengeId: body.challengeId, code: totpCode(body.secret, now()) });
    expect(await gate('/takeAction', { token: added.body.token })).toBe('open');
    expect((await call({ action: 'status' })).body).toEqual({ enrolled: true, verified: false });

    expect((await call({ action: 'appLogin', code: totpCode(body.secret, now()) })).code).toBe(400); // setup used it
    vi.setSystemTime(T0 + 60_000);
    const code = totpCode(body.secret, now());
    const ok = await call({ action: 'appLogin', code });
    expect(await gate('/takeAction', { token: ok.body.token })).toBe('open');
    expect((await call({ action: 'appLogin', code })).code).toBe(400);
  });

  it('stops guessing after 5 wrong codes, even with the right one, for an hour', async () => {
    const { secret } = await addApp();
    vi.setSystemTime(T0 + 60_000);
    const tries = await Promise.all(Array.from({ length: 8 }, () => call({ action: 'appLogin', code: wrong(secret) })));
    expect(tries.map(t => t.code).sort()).toEqual([400, 400, 400, 400, 400, 429, 429, 429]);
    const locked = await call({ action: 'appLogin', code: totpCode(secret, now()) });
    expect(locked.code).toBe(429);
    expect(locked.body.message).not.toMatch(/passkey/i);
    vi.setSystemTime(T0 + 62 * 60_000);
    expect((await call({ action: 'appLogin', code: totpCode(secret, now()) })).code).toBe(200);
  });

  it('a second setup cannot replace an app, even if it started earlier', async () => {
    const early = (await call({ action: 'appSetup' })).body;
    const { token } = (await addApp()).res.body;
    expect((await call({ action: 'appSetup' })).code).toBe(401);
    expect((await call({ action: 'appAdd', challengeId: early.challengeId, code: totpCode(early.secret, now()) })).code).toBe(401);
    expect((await call({ action: 'appSetup' }, { token })).code).toBe(400); // one app per mod
  });

  it('rejects codes that are not 6 digits as text', async () => {
    await addApp();
    for (const code of [undefined, 123456, '12345', { $ne: '' }]) expect((await call({ action: 'appLogin', code })).code).toBe(400);
  });
});
