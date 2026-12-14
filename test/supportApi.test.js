import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The support agent API (api/support/*): key auth, the signed-sender check,
// and the flows that change accounts. Models are in-memory fakes; the sender
// check, code hashing and email canonicalization run for real.

const db = vi.hoisted(() => ({
  users: [], requests: [], reports: [], actions: [], games: [], sentMail: [],
}));

const ID = (n) => String(n).padStart(24, '0');

vi.hoisted(() => {
  // A mongoose-ish query: chain methods return itself, awaiting yields the value.
  globalThis.__q = (value) => {
    const q = {
      select: () => q, limit: () => q, sort: () => q, lean: () => q, collation: () => q,
      then: (ok, bad) => Promise.resolve(typeof value === 'function' ? value() : value).then(ok, bad),
    };
    return q;
  };
});

function makeDoc(collection, obj) {
  const doc = { ...obj };
  Object.defineProperty(doc, 'save', { value: async () => { if (!collection.includes(doc)) collection.push(doc); return doc; } });
  Object.defineProperty(doc, 'toObject', { value: () => ({ ...doc }) });
  return doc;
}

vi.mock('../models/User.js', () => {
  const match = (u, f) => Object.entries(f).every(([k, v]) => {
    if (k === '_id' && v?.$in) return v.$in.map(String).includes(String(u._id));
    if (k === 'username' || k === 'email') return (u[k] || '').toLowerCase() === String(v).toLowerCase();
    return String(u[k]) === String(v);
  });
  const User = {
    find: (f) => __q(() => db.users.filter((u) => match(u, f))),
    findOne: (f) => __q(() => db.users.find((u) => match(u, f)) || null),
    findById: (id) => __q(() => db.users.find((u) => String(u._id) === String(id)) || null),
    updateOne: vi.fn(async (f, upd) => { const u = db.users.find((x) => match(x, f)); if (u) Object.assign(u, upd.$set); }),
  };
  return { default: User, USERNAME_COLLATION: {}, EMAIL_COLLATION: {} };
});

vi.mock('../models/SupportRequest.js', () => {
  let n = 900;
  const matches = (r, f) => Object.entries(f).every(([k, v]) => {
    if (k === '_id') return String(r._id) === String(v);
    if (k === 'createdAt') return r.createdAt >= v.$gte;
    if (v && typeof v === 'object' && '$lt' in v) return (r[k] ?? 0) < v.$lt;
    return r[k] === v;
  });
  function SupportRequest(obj) {
    return makeDoc(db.requests, { _id: ID(++n), codeAttempts: 0, createdAt: new Date(), ...obj });
  }
  SupportRequest.create = async (obj) => { const d = SupportRequest(obj); db.requests.push(d); return d; };
  SupportRequest.findById = (id) => __q(() => db.requests.find((r) => String(r._id) === String(id)) || null);
  SupportRequest.find = (f) => __q(() => db.requests.filter((r) => r.status === f.status));
  SupportRequest.countDocuments = async (f) => db.requests.filter((r) => matches(r, f)).length;
  SupportRequest.findOneAndUpdate = async (f, upd) => {
    const r = db.requests.find((x) => matches(x, f));
    if (!r) return null;
    Object.assign(r, upd.$set || {});
    for (const [k, v] of Object.entries(upd.$inc || {})) r[k] = (r[k] || 0) + v;
    return r;
  };
  SupportRequest.updateOne = async (f, upd) => { await SupportRequest.findOneAndUpdate(f, upd); };
  return { default: SupportRequest };
});

vi.mock('../models/SupportAction.js', () => ({
  default: {
    create: async (a) => { db.actions.push({ ...a, createdAt: new Date() }); },
    findOne: (f) => __q(() => db.actions.find((a) => a.tool === f.tool && a.accountId === f.accountId && a.detail?.sent) || null),
  },
}));
vi.mock('../models/Report.js', () => ({
  default: {
    find: () => __q([]),
    countDocuments: async (f) => db.reports.filter((r) => r.reportedBy.accountId === f['reportedBy.accountId']).length,
    findOne: () => __q(null),
    create: async (r) => { const d = { _id: ID(700 + db.reports.length), ...r }; db.reports.push(d); return d; },
  },
}));
vi.mock('../models/Game.js', () => ({
  default: {
    // { 'players.accountId': id } (export) or { 'players.accountId': { $all: [a, b] } } (shared games).
    find: (f) => {
      const want = f['players.accountId'];
      const ids = want?.$all || [want];
      let n = Infinity;
      const rows = () => db.games.filter((g) => {
        if (!ids.every((id) => g.players.some((p) => p.accountId === id))) return false;
        const matches = (filter) => {
          if (filter.createdAt) return (g.createdAt || new Date()) >= filter.createdAt.$gte;
          const target = filter.players?.$elemMatch;
          return !target || g.players.some((p) => p.accountId === target.accountId && p.username === target.username);
        };
        return f.$or ? f.$or.some(matches) : matches(f);
      }).slice(0, n);
      const cursor = () => {
        const it = rows()[Symbol.iterator]();
        return { [Symbol.asyncIterator]: () => ({ next: async () => it.next() }), close: async () => {} };
      };
      const q = {
        sort: () => q, select: () => q, lean: () => q, cursor,
        limit: (k) => { n = k; return q; },
        then: (ok, bad) => Promise.resolve(rows()).then(ok, bad),
      };
      return q;
    },
  },
}));
vi.mock('../models/ModerationLog.js', () => ({ default: { find: () => __q([]) } }));
vi.mock('../models/UserStats.js', () => ({ default: { find: () => __q([]) } }));
vi.mock('../models/Map.js', () => ({ default: { find: () => __q([]) } }));
vi.mock('../models/StampLedger.js', () => ({ default: { find: () => __q([]) } }));
vi.mock('../models/NameChangeRequest.js', () => ({ default: { find: () => __q([]) } }));
vi.mock('../models/DailyChallengeScore.js', () => ({ default: { find: () => __q([]) } }));
vi.mock('../serverUtils/cacheBus.js', () => ({ syncedClearCache: vi.fn() }));
vi.mock('recachegoose', () => ({ default: { clearCache: vi.fn() } }));
vi.mock('../serverUtils/bannedIdentities.js', () => ({
  normalizeEmail: (e) => (typeof e === 'string' && e.trim() ? e.trim().toLowerCase() : null),
  findBannedIdentity: vi.fn(async () => null),
}));
vi.mock('../serverUtils/findUserByEmail.js', () => ({
  findUserByEmail: async (email) => db.users.find((u) => (u.email || '').toLowerCase() === email.toLowerCase()) || null,
}));
vi.mock('../serverUtils/support/mail.js', () => ({
  sendSupportMail: vi.fn(async (m) => { db.sentMail.push(m); return { ok: true }; }),
}));

const KEY = 'test-support-key';

// The header block Purelymail stores for a signed email from `from`.
function signed(from) {
  const domain = from.split('@')[1];
  return [
    'Return-Path: <x@y>',
    `Authentication-Results: purelymail.com; spf=pass (ok) smtp.mailfrom=${domain}; dkim=pass header.i=${domain}; dmarc=pass (p=none) header.from=${from}`,
    `Received: from mail.${domain} ([1.2.3.4])`,
    'Received: by 2002:a05::1 with SMTP id x',
    `From: Player <${from}>`,
    'Subject: help',
  ].join('\r\n');
}
// What a forger can send: a From line, plus any fake verdict they like, which
// lands BELOW the Received line our host adds, and our host's real verdict on top.
function forged(from) {
  const domain = from.split('@')[1];
  return [
    `Authentication-Results: purelymail.com; spf=fail smtp.mailfrom=evil.test; dkim=none; dmarc=fail (p=none) header.from=${domain}`,
    'Received: from evil.test ([6.6.6.6])',
    `Authentication-Results: purelymail.com; dkim=pass header.i=${domain}; dmarc=pass header.from=${from}`,
    `From: <${from}>`,
  ].join('\r\n');
}

async function call(route, body, { key = KEY, method = 'POST' } = {}) {
  const handler = (await import(`../api/support/${route}.js`)).default;
  const res = { status: vi.fn().mockReturnThis(), json: vi.fn() };
  await handler({ method, body, headers: key ? { 'x-support-key': key } : {} }, res);
  return { status: res.status.mock.calls[0]?.[0], body: res.json.mock.calls[0]?.[0] };
}

function addUser(n, fields) {
  const u = makeDoc(db.users, { _id: ID(n), secret: `secret-${n}`, crazyGamesId: '', ...fields });
  db.users.push(u);
  return u;
}

const codeIn = (to) => db.sentMail.filter((m) => m.to === to).at(-1)?.subject.match(/^(\d{6})/)?.[1];

beforeEach(() => {
  for (const k of Object.keys(db)) db[k].length = 0;
  process.env.SUPPORT_AGENT_KEY = KEY;
});
afterEach(() => { delete process.env.SUPPORT_AGENT_KEY; });

describe('support key', () => {
  it('is off without SUPPORT_AGENT_KEY', async () => {
    delete process.env.SUPPORT_AGENT_KEY;
    expect((await call('lookupAccount', { username: 'a' })).status).toBe(503);
  });
  it('rejects a wrong key and non-POST', async () => {
    expect((await call('lookupAccount', { username: 'a' }, { key: 'nope' })).status).toBe(401);
    expect((await call('lookupAccount', { username: 'a' }, { method: 'GET' })).status).toBe(405);
  });
  it('is required for approvals', async () => {
    expect((await call('decide', { requestId: ID(1), decision: 'approve' }, { key: null })).status).toBe(401);
    expect((await call('pending', {}, { key: 'nope' })).status).toBe(401);
  });
});

describe('verifySender', () => {
  it('trusts only our host\'s topmost verdict above every Received line', async () => {
    const { verifySender } = await import('../serverUtils/support/verifySender.js');
    expect(verifySender(signed('bob@gmail.com'))).toMatchObject({ email: 'bob@gmail.com', verified: true });
    expect(verifySender(forged('bob@gmail.com'))).toMatchObject({ email: 'bob@gmail.com', verified: false });
    // A sender-written verdict with no verdict from our host above it.
    const fakeOnly = 'Received: from evil.test\r\nAuthentication-Results: purelymail.com; dmarc=pass header.from=bob@gmail.com\r\nFrom: bob@gmail.com';
    expect(verifySender(fakeOnly).verified).toBe(false);
    // Someone else's server, two From lines, or dmarc=pass for another address.
    expect(verifySender(signed('bob@gmail.com').replace('purelymail.com;', 'mx.evil.test;')).verified).toBe(false);
    expect(verifySender(`${signed('bob@gmail.com')}\r\nFrom: other@gmail.com`).verified).toBe(false);
    expect(verifySender(signed('bob@gmail.com').replace('header.from=bob@gmail.com', 'header.from=x@evil.test').replace('dkim=pass header.i=gmail.com', 'dkim=pass header.i=evil.test')).verified).toBe(false);
  });
  it('accepts an aligned DKIM pass when the domain has no DMARC record', async () => {
    const { verifySender } = await import('../serverUtils/support/verifySender.js');
    const school = 'Authentication-Results: purelymail.com; spf=pass; dkim=pass header.d=district.k12.us; dmarc=none header.from=kid@mail.district.k12.us\r\nReceived: x\r\nFrom: kid@mail.district.k12.us';
    expect(verifySender(school).verified).toBe(true);
  });
  it('handles the shapes seen in the real inbox', async () => {
    const { verifySender } = await import('../serverUtils/support/verifySender.js');
    const v = (ar, from) => verifySender(`Authentication-Results: purelymail.com; ${ar}\r\nReceived: x\r\nFrom: ${from}`);
    // Several signing domains in one clause (SES relay + own domain).
    expect(v('spf=pass smtp.mailfrom=amazonses.com; dkim=pass header.i=amazonses.com header.i=worldguessr.forum; dmarc=none', 'n@worldguessr.forum').verified).toBe(true);
    // SPF alone is never proof: shared providers pass SPF for many domains.
    expect(v('spf=pass (ok) smtp.mailfrom=salescom.dk; dkim=none; dmarc=none', 'kent@salescom.dk').verified).toBe(false);
    // DMARC pass only for the exact address Purelymail evaluated.
    expect(v('dkim=pass header.i=gmail.com; dmarc=pass header.from=gmail.com', 'b@gmail.com').verified).toBe(false);
    // A fake "dmarc=pass" inside a comment does not count.
    expect(v('spf=pass (x; dmarc=pass header.from=b@gmail.com) smtp.mailfrom=evil.test; dmarc=fail header.from=b@gmail.com', 'b@gmail.com').verified).toBe(false);
    // Google's generic signing domain is not the school's domain.
    expect(v('spf=none; dkim=pass header.i=aluno-x-com-br.20251104.gappssmtp.com; dmarc=none', 'm@aluno.x.com.br').verified).toBe(false);
    // A failed DMARC verdict is final even if something else passed.
    expect(v('spf=pass smtp.mailfrom=gmail.com; dkim=none; dmarc=fail header.from=gmail.com', 'b@gmail.com').verified).toBe(false);
  });
  it('refuses From lines that hide a second address (attacker signing from the same domain)', async () => {
    const { verifySender } = await import('../serverUtils/support/verifySender.js');
    const verdict = 'Authentication-Results: purelymail.com; dkim=pass header.i=gmail.com; dmarc=pass (p=none) header.from=attacker@gmail.com\r\nReceived: x\r\n';
    for (const from of ['"<victim@gmail.com>" <attacker@gmail.com>', 'attacker@gmail.com (<victim@gmail.com>)', '=?utf-8?q?x?= <victim@gmail.com> <attacker@gmail.com>', 'a@gmail.com, victim@gmail.com']) {
      expect(verifySender(`${verdict}From: ${from}`).verified).toBe(false);
    }
    expect(verifySender(`${verdict}From: "Attacker" <attacker@gmail.com>`)).toMatchObject({ email: 'attacker@gmail.com', verified: true });
  });
});

describe('lookupAccount', () => {
  it('returns the support view without the email or secret', async () => {
    addUser(1, { username: 'DiCE_unknown', email: 'dex@gmail.com', banned: true, banType: 'temporary', banPublicNote: 'External help', banReason: 'INTERNAL' });
    const { status, body } = await call('lookupAccount', { username: 'dice_unknown', rawHeaders: signed('dex@gmail.com') });
    expect(status).toBe(200);
    const [a] = body.accounts;
    expect(a).toMatchObject({ username: 'DiCE_unknown', emailMasked: 'd***@gmail.com', requesterOwnsAccount: true });
    expect(a.ban).toEqual({ banned: true, type: 'temporary', expiresAt: null, publicNote: 'External help' });
    expect(JSON.stringify(body)).not.toMatch(/dex@gmail\.com|secret-1|INTERNAL/);
  });
  it('a forged From never counts as the owner', async () => {
    addUser(1, { username: 'victim', email: 'victim@gmail.com' });
    const { body } = await call('lookupAccount', { username: 'victim', rawHeaders: forged('victim@gmail.com') });
    expect(body.accounts[0].requesterOwnsAccount).toBe(false);
  });
  it('says which account an address has only to that address\'s verified owner', async () => {
    addUser(1, { username: 'secretname', email: 'kid@gmail.com' });
    expect((await call('lookupAccount', { email: 'kid@gmail.com', rawHeaders: signed('nosy@gmail.com') })).status).toBe(403);
    expect((await call('lookupAccount', { email: 'kid@gmail.com', rawHeaders: forged('kid@gmail.com') })).status).toBe(403);
    const ok = await call('lookupAccount', { email: 'kid@gmail.com', rawHeaders: signed('kid@gmail.com') });
    expect(ok.body.accounts[0].username).toBe('secretname');
  });
  it('wants exactly one identifier', async () => {
    expect((await call('lookupAccount', { username: 'a', accountId: ID(1) })).status).toBe(400);
  });
});

describe('scheduleDeletion', () => {
  it('refuses a forged or foreign sender and logs the refusal', async () => {
    addUser(1, { email: 'owner@gmail.com' });
    expect((await call('scheduleDeletion', { accountId: ID(1), rawHeaders: forged('owner@gmail.com') })).body.error).toBe('senderNotVerified');
    expect((await call('scheduleDeletion', { accountId: ID(1), rawHeaders: signed('someone@gmail.com') })).body.error).toBe('notAccountOwner');
    expect(db.users[0].scheduledDeletionAt).toBeUndefined();
    expect(db.actions.filter((a) => a.detail?.refused)).toHaveLength(2);
  });
  it('schedules 30 days out for the signed owner, no code, once', async () => {
    addUser(1, { email: 'owner@gmail.com' });
    const r = await call('scheduleDeletion', { accountId: ID(1), rawHeaders: signed('Owner@gmail.com') });
    expect(r.status).toBe(200);
    expect(db.sentMail).toHaveLength(0);
    const days = (db.users[0].scheduledDeletionAt - Date.now()) / 86400000;
    expect(days).toBeGreaterThan(29.9);
    const again = await call('scheduleDeletion', { accountId: ID(1), rawHeaders: signed('owner@gmail.com') });
    expect(again.body.alreadyScheduled).toBe(true);
  });
});

describe('email change', () => {
  it('signed by the current address: applied at once, no code, both addresses told', async () => {
    addUser(1, { username: 'Spars85', email: 'old@school.org' });
    const r = await call('emailChangeStart', { accountId: ID(1), newEmail: 'new@gmail.com', rawHeaders: signed('old@school.org') });
    expect(r.body.status).toBe('applied');
    expect(db.users[0].email).toBe('new@gmail.com');
    expect(db.requests[0].previousEmail).toBe('old@school.org');
    expect(db.sentMail.map((m) => m.to).sort()).toEqual(['new@gmail.com', 'old@school.org']);
    expect(db.sentMail.every((m) => !/\d{6}/.test(m.subject))).toBe(true);
  });

  it('a forged From of the owner cannot take the account (regression)', async () => {
    addUser(1, { username: 'victim', email: 'victim@gmail.com' });
    addUser(2, { username: 'mod', staff: true });
    const start = await call('emailChangeStart', { accountId: ID(1), newEmail: 'thief@evil.test', rawHeaders: forged('victim@gmail.com') });
    expect(start.body.status).toBe('code_sent');
    // Players paste codes with spaces; only the digits count.
    const spaced = codeIn('thief@evil.test').replace(/^(\d{3})/, '$1 ');
    const confirm = await call('emailChangeConfirm', { requestId: start.body.requestId, code: spaced });
    expect(confirm.body.status).toBe('awaiting_approval');
    expect(db.users[0].email).toBe('victim@gmail.com');
  });

  it('can reach the current address: code goes there, the right code applies it with no staff step', async () => {
    addUser(1, { username: 'DiCE_unknown', email: 'old@gmail.com' });
    const start = await call('emailChangeStart', { accountId: ID(1), newEmail: 'new@gmail.com', rawHeaders: signed('new@gmail.com'), canReachCurrentEmail: true });
    expect(start.body).toMatchObject({ status: 'code_sent', codeSentTo: 'o***@gmail.com' });
    expect(codeIn('new@gmail.com')).toBeUndefined();
    const mail = db.sentMail.find((m) => m.to === 'old@gmail.com');
    expect(mail.text).toContain('new@gmail.com');
    const code = codeIn('old@gmail.com');
    const confirm = await call('emailChangeConfirm', { requestId: start.body.requestId, code });
    expect(confirm.body).toMatchObject({ status: 'applied', newEmail: 'new@gmail.com' });
    expect(db.users[0].email).toBe('new@gmail.com');
    expect(db.users[0].secret).toBe('secret-1'); // owner proven: not signed out
    expect(db.requests[0]).toMatchObject({ status: 'applied', mode: 'self', previousEmail: 'old@gmail.com' });
    expect(db.sentMail.filter((m) => /changed/.test(m.subject)).map((m) => m.to).sort()).toEqual(['new@gmail.com', 'old@gmail.com']);
    // The used code cannot apply anything twice.
    expect((await call('emailChangeConfirm', { requestId: start.body.requestId, code })).status).toBe(409);
  });

  it('a stranger claiming the current address is reachable gets nothing: the code goes to the owner', async () => {
    addUser(1, { username: 'victim', email: 'victim@gmail.com' });
    const start = await call('emailChangeStart', { accountId: ID(1), newEmail: 'thief@evil.test', rawHeaders: signed('thief@evil.test'), canReachCurrentEmail: true });
    expect(start.body.status).toBe('code_sent');
    expect(db.sentMail.map((m) => m.to)).toEqual(['victim@gmail.com']);
    const guess = codeIn('victim@gmail.com') === '123456' ? '654321' : '123456';
    expect((await call('emailChangeConfirm', { requestId: start.body.requestId, code: guess })).body.error).toBe('wrongCode');
    expect(db.users[0].email).toBe('victim@gmail.com');
  });

  it('signed by the NEW address: no code, straight to staff, then applied', async () => {
    addUser(1, { username: 'ZeusBolt', email: 'kid@school.org' });
    addUser(2, { username: 'mod', staff: true });
    const start = await call('emailChangeStart', { accountId: ID(1), newEmail: 'kid@gmail.com', rawHeaders: signed('kid@gmail.com') });
    expect(start.body).toMatchObject({ status: 'awaiting_approval', codeSentTo: null });
    expect(db.sentMail).toHaveLength(0);

    const pending = await call('pending', {});
    expect(pending.body.requests).toHaveLength(1);
    const decided = await call('decide', { requestId: start.body.requestId, decision: 'approve' });
    expect(decided.body.status).toBe('applied');
    expect(db.users[0].email).toBe('kid@gmail.com');
    // A second click finds nothing left to approve.
    const twice = await call('decide', { requestId: start.body.requestId, decision: 'approve' });
    expect(twice.status).toBe(409);
  });

  it('refuses an old queued request once the account\'s address has changed', async () => {
    addUser(1, { username: 'a', email: 'a@school.org' });
    addUser(2, { username: 'mod', staff: true });
    const start = await call('emailChangeStart', { accountId: ID(1), newEmail: 'thief@gmail.com', rawHeaders: signed('thief@gmail.com') });
    db.users[0].email = 'a2@gmail.com'; // the owner moved it meanwhile
    const decided = await call('decide', { requestId: start.body.requestId, decision: 'approve' });
    expect(decided.body.error).toBe('accountChanged');
    expect(db.users[0].email).toBe('a2@gmail.com');
  });

  it('does not say who owns an address that is taken', async () => {
    addUser(1, { email: 'a@gmail.com' });
    addUser(2, { username: 'siberian_max', email: 'taken@gmail.com' });
    const r = await call('emailChangeStart', { accountId: ID(1), newEmail: 'taken@gmail.com', rawHeaders: signed('a@gmail.com') });
    expect(r).toMatchObject({ status: 409, body: { error: 'emailInUse' } });
    expect(JSON.stringify(r.body)).not.toMatch(/siberian_max|000000000000000000000002/);
  });

  it('leaves CrazyGames-only accounts to a person', async () => {
    addUser(1, { username: 'WYterrainless', crazyGamesId: 'cg-1' });
    const r = await call('emailChangeStart', { accountId: ID(1), newEmail: 'max@gmail.com', rawHeaders: signed('max@gmail.com') });
    expect(r).toMatchObject({ status: 409, body: { error: 'crazyGamesAccount' } });
  });

  it('caps requests per day and ends a request after five wrong codes', async () => {
    addUser(1, { email: 'a@gmail.com' });
    const start = await call('emailChangeStart', { accountId: ID(1), newEmail: 'b@gmail.com', rawHeaders: forged('a@gmail.com') });
    const bad = codeIn('b@gmail.com') === '123456' ? '654321' : '123456';
    for (let i = 0; i < 5; i++) await call('emailChangeConfirm', { requestId: start.body.requestId, code: bad });
    const late = await call('emailChangeConfirm', { requestId: start.body.requestId, code: codeIn('b@gmail.com') });
    expect(late.status).toBe(409);
    await call('emailChangeStart', { accountId: ID(1), newEmail: 'c@gmail.com', rawHeaders: forged('a@gmail.com') });
    await call('emailChangeStart', { accountId: ID(1), newEmail: 'd@gmail.com', rawHeaders: forged('a@gmail.com') });
    const fourth = await call('emailChangeStart', { accountId: ID(1), newEmail: 'e@gmail.com', rawHeaders: forged('a@gmail.com') });
    expect(fourth.status).toBe(429);
    expect(db.users[0].email).toBe('a@gmail.com');
  });
});

describe('linkLogin', () => {
  it('moves the Apple login to the old account only after staff approval', async () => {
    addUser(1, { username: 'Boulder_55', email: 'warden@icloud.com' });
    addUser(2, { username: null, appleId: 'apple-sub-1' });
    addUser(3, { username: 'mod', staff: true });
    const start = await call('linkLoginStart', {
      fromAccountId: ID(2), toAccountId: ID(1), login: 'apple', rawHeaders: signed('warden@icloud.com'), note: 'New empty Apple account made on Nov 10',
    });
    expect(start.body.status).toBe('awaiting_approval');
    expect(db.requests[0]).toMatchObject({ mode: 'self', requesterVerified: true });
    expect(db.users[0].appleId).toBeUndefined();

    const decided = await call('decide', { requestId: start.body.requestId, decision: 'approve' });
    expect(decided.body).toMatchObject({ status: 'applied', sourceLeftWithoutLogin: true });
    expect(db.users[0].appleId).toBe('apple-sub-1');
    expect(db.users[1].appleId).toBeUndefined();
  });
  it('labels a forged sender as recovery for staff', async () => {
    addUser(1, { username: 'Boulder_55', email: 'warden@icloud.com' });
    addUser(2, { appleId: 'apple-sub-1' });
    await call('linkLoginStart', { fromAccountId: ID(2), toAccountId: ID(1), login: 'apple', rawHeaders: forged('warden@icloud.com'), note: 'x' });
    expect(db.requests[0]).toMatchObject({ mode: 'recovery', requesterVerified: false });
  });
});

describe('exportData', () => {
  it('mails valid gzipped JSON with only the player\'s own guesses, once a day', async () => {
    const { gunzipSync } = await import('zlib');
    addUser(1, { username: 'lur', email: 'lur@deusto.es', friends: ['x'], hearted_maps: { m1: true } });
    db.games.push({
      gameId: 'g1', gameType: 'ranked_duel',
      players: [{ accountId: ID(1), username: 'lur', totalPoints: 9 }, { accountId: ID(2), username: 'opp', totalPoints: 7 }],
      rounds: [{ roundNumber: 1, location: { lat: 1, long: 2, country: 'ES' }, playerGuesses: [
        { accountId: ID(1), guessLat: 1.1, points: 4000 }, { accountId: ID(2), guessLat: 9.9, points: 100 }] }],
    });
    const r = await call('exportData', { accountId: ID(1), rawHeaders: signed('lur@deusto.es') });
    expect(r.body).toMatchObject({ success: true, games: 1, sentTo: 'l***@deusto.es' });
    const mail = db.sentMail[0];
    expect(mail.to).toBe('lur@deusto.es');
    const data = JSON.parse(gunzipSync(mail.attachments[0].content).toString());
    expect(data.account.username).toBe('lur');
    expect(data.games[0].rounds[0].yourGuess).toMatchObject({ guessLat: 1.1, points: 4000 });
    expect(JSON.stringify(data.games)).not.toMatch(/9\.9|000000000000000000000002/);
    expect(data.dailyChallengeScores).toEqual([]);
    const again = await call('exportData', { accountId: ID(1), rawHeaders: signed('lur@deusto.es') });
    expect(again.status).toBe(429);
  });
});

describe('fileReport', () => {
  it('needs a signed owner and a shared multiplayer game', async () => {
    addUser(1, { username: 'reporter', email: 'r@gmail.com' });
    addUser(2, { username: 'cheater' });
    const body = { accountId: ID(1), reportedUsername: 'cheater', reason: 'cheating', description: 'pinpoint every round' };
    expect((await call('fileReport', { ...body, rawHeaders: forged('r@gmail.com') })).body.error).toBe('senderNotVerified');
    expect(await call('fileReport', { ...body, rawHeaders: signed('r@gmail.com') })).toMatchObject({ status: 404, body: { error: 'noSharedGame' } });
  });
  it('never guesses the match for cheating; usernames may use the latest', async () => {
    addUser(1, { username: 'reporter', email: 'r@gmail.com' });
    addUser(2, { username: 'cheater' });
    db.games.push(
      { gameId: 'g2', gameType: 'ranked_duel', players: [{ accountId: ID(1) }, { accountId: ID(2) }] },
      { gameId: 'g1', gameType: 'ranked_duel', players: [{ accountId: ID(1) }, { accountId: ID(2) }] },
    );
    const body = { accountId: ID(1), rawHeaders: signed('r@gmail.com'), reportedUsername: 'cheater', description: 'x' };
    expect(await call('fileReport', { ...body, reason: 'cheating' })).toMatchObject({ status: 409, body: { error: 'multipleSharedGames' } });
    expect(await call('fileReport', { ...body, reason: 'other' })).toMatchObject({ status: 409, body: { error: 'multipleSharedGames' } });
    expect(db.reports).toHaveLength(0);
    const name = await call('fileReport', { ...body, reason: 'inappropriate_username' });
    expect(name).toMatchObject({ status: 200, body: { gameId: 'g2' } });
  });
  it('accepts an older shared match only for a username still used by the same player', async () => {
    addUser(1, { username: 'reporter', email: 'r@gmail.com' });
    addUser(2, { username: 'target' });
    const game = { gameId: 'old', gameType: 'ranked_duel', createdAt: new Date(0),
      players: [{ accountId: ID(1), username: 'target' }, { accountId: ID(2), username: 'different' }] };
    db.games.push(game);
    const report = (reason) => call('fileReport', { accountId: ID(1), rawHeaders: signed('r@gmail.com'), reportedUsername: 'target', reason, description: 'review' });
    expect((await report('inappropriate_username')).body.error).toBe('noSharedGame');
    game.players[1].username = 'target';
    for (const reason of ['cheating', 'other']) expect((await report(reason)).body.error).toBe('noSharedGame');
    expect(db.reports).toHaveLength(0);
    expect(await report('inappropriate_username')).toMatchObject({ status: 200, body: { gameId: 'old' } });
    expect(db.reports[0]).toMatchObject({ reason: 'inappropriate_username' });
  });
  it('files against the latest shared game', async () => {
    addUser(1, { username: 'reporter', email: 'r@gmail.com' });
    addUser(2, { username: 'cheater' });
    db.games.push({ gameId: 'g1', gameType: 'ranked_duel', players: [{ accountId: ID(1) }, { accountId: ID(2) }] });
    const r = await call('fileReport', { accountId: ID(1), rawHeaders: signed('r@gmail.com'), reportedUsername: 'cheater', reason: 'cheating', description: 'pinpoint every round' });
    expect(r.status).toBe(200);
    expect(db.reports[0]).toMatchObject({ gameId: 'g1', relationship: 'opponent', reason: 'cheating' });
    expect(db.reports[0].description).toMatch(/^\[via support email\]/);
  });
});
