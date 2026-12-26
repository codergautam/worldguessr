import { createHash, generateKeyPairSync, randomBytes, sign } from 'crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The passkey step in front of /api/mod: a stolen account login alone must not
// open the dashboard of a mod who turned 2FA on. Uses a software key that makes real signatures.

const db = vi.hoisted(() => ({ users: [], keys: [], challenges: [], sessions: [], n: 0 }));

vi.mock('../models/User.js', () => ({
  default: { findOne: ({ secret }) => ({ lean: async () => db.users.find(u => u.secret === secret) || null }) },
}));
vi.mock('../models/ModPasskey.js', () => ({
  ModPasskey: {
    exists: async ({ userId }) => db.keys.find(k => k.userId === userId) || null,
    deleteMany: async ({ userId }) => { db.keys = db.keys.filter(k => k.userId !== userId); },
    find: ({ userId }) => ({ sort: () => ({ lean: async () => db.keys.filter(k => k.userId === userId) }) }),
    create: async (row) => {
      if (db.keys.some(k => k.credentialId === row.credentialId || (k.userId === row.userId && k.slot === row.slot))) throw Object.assign(new Error('E11000'), { code: 11000 });
      db.keys.push({ _id: ++db.n, tries: 0, triesResetAt: new Date(0), ...row });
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
    findOneAndDelete: async (f) => {
      const i = db.challenges.findIndex(c => c._id === f._id && c.userId === f.userId && c.type === f.type && c.expiresAt > f.expiresAt.$gt);
      return i < 0 ? null : db.challenges.splice(i, 1)[0];
    },
  },
  ModSession: {
    deleteMany: async ({ userId }) => { db.sessions = db.sessions.filter(s => s.userId !== userId); },
    create: async (row) => { db.sessions.push(row); },
    findOne: (f) => ({ lean: async () => db.sessions.find(s => s.tokenHash === f.tokenHash && s.userId === f.userId && s.expiresAt > f.expiresAt.$gt) || null }),
    updateOne: async ({ tokenHash }, { $set }) => { Object.assign(db.sessions.find(s => s.tokenHash === tokenHash), $set); },
  },
}));

const { default: handler } = await import('../api/mod/passkey.js');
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

const sha = v => createHash('sha256').update(v).digest();
const b64 = v => Buffer.from(v).toString('base64url');
function softKey() {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const jwk = publicKey.export({ format: 'jwk' });
  const id = randomBytes(16); let count = 0;
  const cose = Buffer.concat([Buffer.from('a5010203262001215820', 'hex'), Buffer.from(jwk.x, 'base64url'), Buffer.from('225820', 'hex'), Buffer.from(jwk.y, 'base64url')]);
  const counter = () => { const b = Buffer.alloc(4); b.writeUInt32BE(++count); return b; };
  const client = (type, challenge, origin) => Buffer.from(JSON.stringify({ type, challenge, origin }));
  const wrap = (response) => ({ id: b64(id), rawId: b64(id), type: 'public-key', clientExtensionResults: {}, response });
  return {
    register: ({ challenge }, origin = ORIGIN, rp = 'worldguessr.com') => {
      const auth = Buffer.concat([sha(rp), Buffer.from([0x41]), counter(), Buffer.alloc(16), Buffer.from([0, 16]), id, cose]);
      const att = Buffer.concat([Buffer.from('a363666d74646e6f6e656761747453746d74a068617574684461746158', 'hex'), Buffer.from([auth.length]), auth]);
      return wrap({ clientDataJSON: b64(client('webauthn.create', challenge, origin)), attestationObject: b64(att), transports: ['usb'] });
    },
    login: ({ challenge }, origin = ORIGIN, rp = 'worldguessr.com') => {
      const auth = Buffer.concat([sha(rp), Buffer.from([0x01]), counter()]);
      const cd = client('webauthn.get', challenge, origin);
      return wrap({ clientDataJSON: b64(cd), authenticatorData: b64(auth), signature: b64(sign('sha256', Buffer.concat([auth, sha(cd)]), privateKey)) });
    },
  };
}
const enroll = async (key, opts) => {
  const { body } = await call({ action: 'registerOptions' }, opts);
  return call({ action: 'register', challengeId: body.challengeId, response: key.register(body.options) }, opts);
};

beforeEach(() => {
  Object.assign(db, { users: [{ _id: 'u1', username: 'mod', secret: 's-mod', staff: true }, { _id: 'u2', secret: 's-mod2', staff: true }, { _id: 'u3', secret: 's-player' }], keys: [], challenges: [], sessions: [] });
  vi.spyOn(console, 'log').mockImplementation(() => {});
});

describe('gate', () => {
  it('opens with just the login for a mod without 2FA, and never for a player', async () => {
    expect(await gate('/takeAction')).toBe('open');
    expect(await gate('/takeAction', { secret: 's-player' })).toBe(403);
    await enroll(softKey());
    expect(await gate('/takeAction')).toBe(401);
    expect(await gate('/takeAction', { secret: 's-mod2' })).toBe('open'); // someone else's 2FA
  });

  it('can be turned off, but only from an unlocked dashboard', async () => {
    const { token } = (await enroll(softKey())).body;
    expect((await call({ action: 'turnOff' })).code).toBe(401);
    expect(await gate('/takeAction')).toBe(401);
    expect((await call({ action: 'turnOff' }, { token })).code).toBe(200);
    expect(db.sessions).toHaveLength(0);
    expect(await gate('/takeAction')).toBe('open');
  });

  it('with 2FA on, blocks the login on its own, and leaves only the two open paths', async () => {
    await enroll(softKey());
    expect(await gate('/takeAction')).toBe(401);
    expect(await gate('/someFutureRoute')).toBe(401);
    expect(await gate('/takeAction', { token: 'made-up' })).toBe(401);
    expect(await gate('/takeAction', { secret: 's-player' })).toBe(403);
    expect(await gate('/takeAction', { secret: { $ne: null } })).toBe(403);
    expect(await gate('/passkey')).toBe('open');
    expect(await gate('/appealCredits')).toBe('open');
  });

  it('opens with a session, for its own user, until it expires', async () => {
    const { token } = (await enroll(softKey())).body;
    db.keys.push({ userId: 'u2', slot: 0, credentialId: 'other' });
    expect(await gate('/takeAction', { token })).toBe('open');
    expect(await gate('/takeAction', { token, secret: 's-mod2' })).toBe(401);
    db.sessions[0].expiresAt = new Date(Date.now() - 1);
    expect(await gate('/takeAction', { token })).toBe(401);
  });

  it('stays open while it is used, and runs out after 30 days away', async () => {
    const DAY = 24 * 60 * 60 * 1000;
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      const { token } = (await enroll(softKey())).body;
      for (let i = 0; i < 4; i++) {
        vi.setSystemTime(Date.now() + 20 * DAY);
        expect(await gate('/takeAction', { token })).toBe('open');
      }
      vi.setSystemTime(Date.now() + 31 * DAY);
      expect(await gate('/takeAction', { token })).toBe(401);
    } finally { vi.useRealTimers(); }
  });
});

describe('keys', () => {
  it('sets up a key, then unlocks with it', async () => {
    const key = softKey();
    expect((await call({ action: 'status' })).body).toMatchObject({ enrolled: false, verified: true });
    await enroll(key);
    expect((await call({ action: 'status' })).body).toMatchObject({ enrolled: true, verified: false });
    const { body } = await call({ action: 'loginOptions' });
    const response = key.login(body.options);
    const ok = await call({ action: 'login', challengeId: body.challengeId, response });
    expect(ok.code).toBe(200);
    expect(await gate('/takeAction', { token: ok.body.token })).toBe('open');
    // the same answer cannot be replayed
    expect((await call({ action: 'login', challengeId: body.challengeId, response })).code).toBe(400);
  });

  it('a stolen login cannot add a key once one exists, an unlocked dashboard can', async () => {
    const early = (await call({ action: 'registerOptions' })).body; // started before the real mod finished
    const { token } = (await enroll(softKey())).body;
    expect((await call({ action: 'registerOptions' })).code).toBe(401);
    expect((await call({ action: 'register', challengeId: early.challengeId, response: softKey().register(early.options) })).code).toBe(401);
    expect((await enroll(softKey(), { token })).code).toBe(200);
    expect(db.keys.map(k => k.slot)).toEqual([0, 1]);
  });

  it('rejects another key, a bad signature, another site and non-staff', async () => {
    const key = softKey(); const other = softKey();
    await enroll(key);
    const attempt = async (make) => {
      const { body } = await call({ action: 'loginOptions' });
      return (await call({ action: 'login', challengeId: body.challengeId, response: make(body.options) })).code;
    };
    expect(await attempt(o => other.login(o))).toBe(400);
    expect(await attempt(o => ({ ...other.login(o), id: key.login(o).id, rawId: key.login(o).id }))).toBe(400);
    expect(await attempt(o => key.login(o, 'https://evil.example'))).toBe(400);
    expect(await attempt(o => key.login(o, ORIGIN, 'evil.example'))).toBe(400);
    expect(await attempt(o => key.login(o))).toBe(200);
    expect((await call({ action: 'status' }, { origin: 'https://evil.example' })).code).toBe(403);
    expect((await call({ action: 'status', secret: 's-player' })).code).toBe(403);
  });
});

describe('authenticator app', () => {
  const T0 = 1_800_000_000_000;
  const now = () => Math.floor(Date.now() / 30000);
  beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'], now: T0 }); vi.spyOn(console, 'warn').mockImplementation(() => {}); });
  afterEach(() => vi.useRealTimers());
  const addApp = async (opts) => {
    const { body } = await call({ action: 'appSetup' }, opts);
    const res = await call({ action: 'appAdd', challengeId: body.challengeId, code: totpCode(body.secret, now()) }, opts);
    return { secret: body.secret, uri: body.uri, res };
  };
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
    expect((await call({ action: 'status' })).body).toEqual({ enrolled: true, verified: false, hasKey: false, hasApp: true });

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
    expect((await call({ action: 'appLogin', code: totpCode(secret, now()) })).code).toBe(429);
    vi.setSystemTime(T0 + 62 * 60_000);
    expect((await call({ action: 'appLogin', code: totpCode(secret, now()) })).code).toBe(200);
  });

  it('a stolen login cannot add an app or a key once either exists', async () => {
    const early = (await call({ action: 'appSetup' })).body;
    const { token } = (await enroll(softKey())).body;
    expect((await call({ action: 'appSetup' })).code).toBe(401);
    expect((await call({ action: 'appAdd', challengeId: early.challengeId, code: totpCode(early.secret, now()) })).code).toBe(401);
    expect((await addApp({ token })).res.code).toBe(200);
    expect((await call({ action: 'appSetup' }, { token })).code).toBe(400); // one app per mod
    db.keys = db.keys.filter(k => k.type === 'app');
    expect((await call({ action: 'registerOptions' })).code).toBe(401);
  });

  it('rejects codes that are not 6 digits as text', async () => {
    await addApp();
    for (const code of [undefined, 123456, '12345', { $ne: '' }]) expect((await call({ action: 'appLogin', code })).code).toBe(400);
  });
});
