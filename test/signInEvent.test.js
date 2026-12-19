import { describe, it, expect, afterEach, vi } from 'vitest';
import { signInEvent, firstUsernameSignUpEvent, emailVerifyCreatedAccount, claimSignUpOnce } from '../components/auth/signInEvent.js';

// Google Ads bids on the GA4 sign_up event, so these rules decide what one
// conversion is: exactly one sign_up per account, when it has a username.
describe('signInEvent', () => {
  it('a new email account is the sign_up (it is created with its name)', () => {
    expect(signInEvent('email', { username: 'geo_kid', isNewAccount: true }))
      .toEqual({ name: 'sign_up', params: { method: 'email' } });
  });

  it('an existing email account is a login', () => {
    expect(signInEvent('email', { username: 'geo_kid', isNewAccount: false }))
      .toEqual({ name: 'login', params: { method: 'email' } });
  });

  it('Google or Apple without a username is a login that needs a name, never sign_up', () => {
    for (const method of ['google', 'apple']) {
      expect(signInEvent(method, { username: undefined }))
        .toEqual({ name: 'login', params: { method, needs_username: true } });
      expect(signInEvent(method, { username: null }))
        .toEqual({ name: 'login', params: { method, needs_username: true } });
    }
  });

  it('Google or Apple with a username is a plain login', () => {
    expect(signInEvent('google', { username: 'geo_kid' })).toEqual({ name: 'login', params: { method: 'google' } });
    expect(signInEvent('apple', { username: 'geo_kid' })).toEqual({ name: 'login', params: { method: 'apple' } });
  });

  it('isNewAccount on a Google or Apple response does not make it a sign_up', () => {
    expect(signInEvent('google', { isNewAccount: true }).name).toBe('login');
  });
});

describe('emailVerifyCreatedAccount', () => {
  it('trusts isNewAccount: true', () => {
    expect(emailVerifyCreatedAccount({ isNewAccount: true, username: 'x' }, 'geo_kid')).toBe(true);
  });

  it('a slow signup whose retry reports isNewAccount: false still counts when the name is ours', () => {
    expect(emailVerifyCreatedAccount({ isNewAccount: false, username: 'geo_kid' }, 'geo_kid')).toBe(true);
    expect(signInEvent('email', { username: 'geo_kid', isNewAccount: emailVerifyCreatedAccount({ isNewAccount: false, username: 'geo_kid' }, 'geo_kid') }).name)
      .toBe('sign_up');
  });

  it('an existing account is a login', () => {
    // Code step for a known address: no name was sent.
    expect(emailVerifyCreatedAccount({ isNewAccount: false, username: 'geo_kid' }, null)).toBe(false);
    // New-account step, but the account appeared meanwhile (a Google sign-in
    // created it without a name, or it has another name).
    expect(emailVerifyCreatedAccount({ isNewAccount: false, username: undefined }, 'geo_kid')).toBe(false);
    expect(emailVerifyCreatedAccount({ isNewAccount: false, username: 'someone' }, 'geo_kid')).toBe(false);
  });
});

describe('firstUsernameSignUpEvent', () => {
  it('a first name save is the sign_up, with the method when known', () => {
    expect(firstUsernameSignUpEvent({ ok: true, data: { success: true, firstUsername: true } }, 'google'))
      .toEqual({ name: 'sign_up', params: { method: 'google' } });
    expect(firstUsernameSignUpEvent({ ok: true, data: { success: true, firstUsername: true } }, null))
      .toEqual({ name: 'sign_up', params: {} });
  });

  it('a server without the firstUsername field still counts the first save', () => {
    expect(firstUsernameSignUpEvent({ ok: true, data: { success: true } }, 'apple'))
      .toEqual({ name: 'sign_up', params: { method: 'apple' } });
  });

  it('a rename (account already had a name) is not a sign_up', () => {
    expect(firstUsernameSignUpEvent({ ok: true, data: { success: true, firstUsername: false } }, 'google')).toBeNull();
  });

  it('a name change waiting for moderator review is not a sign_up', () => {
    expect(firstUsernameSignUpEvent({ ok: true, data: { success: true, pendingReview: true } }, 'google')).toBeNull();
  });

  it('a failed save is not a sign_up', () => {
    expect(firstUsernameSignUpEvent({ ok: false, status: 400, data: { message: 'taken' } }, 'google')).toBeNull();
    expect(firstUsernameSignUpEvent({ ok: false, status: 0, data: { error: 'errorNetworkRequest' } }, 'google')).toBeNull();
    expect(firstUsernameSignUpEvent(undefined, 'google')).toBeNull();
  });
});

describe('claimSignUpOnce', () => {
  const fakeStorage = () => {
    const data = new Map();
    return { getItem: (k) => (data.has(k) ? data.get(k) : null), setItem: (k, v) => data.set(k, String(v)) };
  };
  afterEach(() => { vi.unstubAllGlobals(); });

  it('a stale second tab that saves the same name sends no second sign_up', () => {
    vi.stubGlobal('window', { localStorage: fakeStorage() });
    // api/setName.js answers firstUsername: true to both saves (the second
    // looks like a retried save of the same name).
    const res = { ok: true, data: { success: true, firstUsername: true } };
    const sent = [];
    for (let tab = 0; tab < 2; tab++) {
      const ev = firstUsernameSignUpEvent(res, 'google');
      if (ev && claimSignUpOnce('acc1')) sent.push(ev.name);
    }
    expect(sent).toEqual(['sign_up']);
  });

  it('is kept per account', () => {
    vi.stubGlobal('window', { localStorage: fakeStorage() });
    expect(claimSignUpOnce('acc1')).toBe(true);
    expect(claimSignUpOnce('acc2')).toBe(true);
    expect(claimSignUpOnce('acc1')).toBe(false);
  });

  it('sends when it cannot keep the mark (no account id, storage blocked)', () => {
    vi.stubGlobal('window', { get localStorage() { throw new Error('SecurityError'); } });
    expect(claimSignUpOnce('acc1')).toBe(true);
    expect(claimSignUpOnce(undefined)).toBe(true);
  });
});

describe('one Google account, start to finish', () => {
  it('reports exactly one sign_up', () => {
    const events = [];
    const log = (ev) => { if (ev) events.push(ev.name); };
    // Signs in, leaves without a name, comes back twice.
    log(signInEvent('google', { username: undefined }));
    log(signInEvent('google', { username: undefined }));
    log(signInEvent('google', { username: undefined }));
    // A save that fails, then the first good save.
    log(firstUsernameSignUpEvent({ ok: false, status: 400, data: {} }, 'google'));
    log(firstUsernameSignUpEvent({ ok: true, data: { success: true, firstUsername: true } }, 'google'));
    // A second tab that still showed the modal saves again (server: rename).
    log(firstUsernameSignUpEvent({ ok: true, data: { success: true, firstUsername: false } }, 'google'));
    // Later logins.
    log(signInEvent('google', { username: 'geo_kid' }));
    expect(events.filter((n) => n === 'sign_up')).toHaveLength(1);
    expect(events.filter((n) => n === 'login')).toHaveLength(4);
  });
});
