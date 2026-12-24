import { createHash, generateKeyPairSync, randomBytes, sign } from 'crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// The passkey step in front of /api/mod: a stolen account login alone must not
// open the dashboard. Uses a software key that makes real signatures.

const db = vi.hoisted(() => ({ users: [], keys: [], challenges: [], sessions: [], n: 0 }));

vi.mock('../models/User.js', () => ({
  default: { findOne: ({ secret }) => ({ lean: async () => db.users.find(u => u.secret === secret) || null }) },
}));
vi.mock('../models/ModPasskey.js', () => ({
  ModPasskey: {
    find: ({ userId }) => ({ sort: () => ({ lean: async () => db.keys.filter(k => k.userId === userId) }) }),
    create: async (row) => {
      if (db.keys.some(k => k.credentialId === row.credentialId || (k.userId === row.userId && k.slot === row.slot))) throw Object.assign(new Error('E11000'), { code: 11000 });
      db.keys.push({ _id: ++db.n, ...row });
    },
    updateOne: async ({ _id }, { $set }) => { Object.assign(db.keys.find(k => k._id === _id), $set); },
  },
  ModChallenge: {
    create: async (row) => { const r = { _id: String(++db.n).padStart(24, '0'), ...row }; db.challenges.push(r); return r; },
    findOneAndDelete: async (f) => {
      const i = db.challenges.findIndex(c => c._id === f._id && c.userId === f.userId && c.type === f.type && c.expiresAt > f.expiresAt.$gt);
      return i < 0 ? null : db.challenges.splice(i, 1)[0];
    },
  },
  ModSession: {
    create: async (row) => { db.sessions.push(row); },
    findOne: (f) => ({ lean: async () => db.sessions.find(s => s.tokenHash === f.tokenHash && s.userId === f.userId && s.expiresAt > f.expiresAt.$gt) || null }),
  },
}));

const { default: handler } = await import('../api/mod/passkey.js');
const { requireModSession } = await import('../serverUtils/modSession.js');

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
  it('blocks the account login on its own, and leaves only the two open paths', async () => {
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
    expect(await gate('/takeAction', { token })).toBe('open');
    expect(await gate('/takeAction', { token, secret: 's-mod2' })).toBe(401);
    db.sessions[0].expiresAt = new Date(Date.now() - 1);
    expect(await gate('/takeAction', { token })).toBe(401);
  });
});

describe('keys', () => {
  it('sets up a key, then unlocks with it', async () => {
    const key = softKey();
    expect((await call({ action: 'status' })).body).toEqual({ enrolled: false, verified: false });
    await enroll(key);
    expect((await call({ action: 'status' })).body).toEqual({ enrolled: true, verified: false });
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
