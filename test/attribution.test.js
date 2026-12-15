import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  touchFromLocation,
  hasCampaignData,
  firstTouchUserProperties,
  attributionQuery,
  sanitizeAcquisition,
  FIRST_TOUCH_KEY,
  LAST_TOUCH_KEY,
} from '../components/utils/attribution.js';

const NOW = Date.UTC(2026, 11, 9, 12, 0, 0);
const PAID = '?utm_source=google&utm_medium=cpc&utm_campaign=search-spain&gclid=abc123';

describe('touchFromLocation', () => {
  it('reads the campaign params, the referrer host and the landing path', () => {
    const t = touchFromLocation(PAID + '&foo=bar', '/es', 'https://www.google.com/search?q=me%40mail.com', NOW);
    expect(t).toEqual({
      utm_source: 'google',
      utm_medium: 'cpc',
      utm_campaign: 'search-spain',
      gclid: 'abc123',
      referrer: 'www.google.com',
      landing_path: '/es',
      landed_at: new Date(NOW).toISOString(),
    });
  });

  it('keeps no referrer path or query, and no unknown params', () => {
    const t = touchFromLocation('?email=a%40b.com', '/daily', 'https://example.org/page?user=me', NOW);
    expect(t.referrer).toBe('example.org');
    expect(t).not.toHaveProperty('email');
    expect(hasCampaignData(t)).toBe(false);
  });

  it('a direct visit has only a path and a time', () => {
    const t = touchFromLocation('', '/', '', NOW);
    expect(t).toEqual({ landing_path: '/', landed_at: new Date(NOW).toISOString() });
  });

  it('caps long values', () => {
    const t = touchFromLocation('?utm_campaign=' + 'x'.repeat(500), '/', '', NOW);
    expect(t.utm_campaign).toHaveLength(200);
  });

  it('counts click ids alone as campaign data', () => {
    expect(hasCampaignData(touchFromLocation('?gbraid=1', '/', '', NOW))).toBe(true);
    expect(hasCampaignData(touchFromLocation('?wbraid=1', '/', '', NOW))).toBe(true);
  });
});

describe('firstTouchUserProperties', () => {
  it('sets only the properties the first touch has, cut to GA4 limits', () => {
    expect(firstTouchUserProperties({ utm_source: 'google', utm_campaign: 'search-us' }))
      .toEqual({ first_utm_source: 'google', first_utm_campaign: 'search-us' });
    expect(firstTouchUserProperties({ landing_path: '/' })).toEqual({});
    expect(firstTouchUserProperties({ utm_campaign: 'c'.repeat(50) }).first_utm_campaign).toHaveLength(36);
  });
});

describe('attributionQuery (daily pushState)', () => {
  it('keeps only utm_* and click ids, in a fixed order', () => {
    expect(attributionQuery('?map=world&gclid=g1&utm_source=google&utm_campaign=search-us&party=123'))
      .toBe('?utm_source=google&utm_campaign=search-us&gclid=g1');
  });

  it('is empty when there are none', () => {
    expect(attributionQuery('')).toBe('');
    expect(attributionQuery('?map=world')).toBe('');
    expect(attributionQuery(undefined)).toBe('');
  });

  it('round-trips encoded values', () => {
    const q = attributionQuery('?utm_term=geo%20guess%26game');
    expect(new URLSearchParams(q).get('utm_term')).toBe('geo guess&game');
  });
});

describe('sanitizeAcquisition', () => {
  it('keeps known keys and turns landed_at into a Date', () => {
    const out = sanitizeAcquisition({
      utm_source: 'google', utm_campaign: 'search-us', gclid: 'g1',
      referrer: 'www.google.com', landing_path: '/', landed_at: new Date(NOW).toISOString(),
    }, NOW);
    expect(out).toEqual({
      utm_source: 'google', utm_campaign: 'search-us', gclid: 'g1',
      referrer: 'www.google.com', landing_path: '/', landed_at: new Date(NOW),
    });
  });

  it('rejects anything that is not a plain object', () => {
    for (const v of [null, undefined, 'x', 42, [], ['utm_source']]) {
      expect(sanitizeAcquisition(v, NOW)).toBeNull();
    }
  });

  it('drops unknown keys, non-strings and operator-like objects', () => {
    const out = sanitizeAcquisition({
      utm_source: { $gt: '' }, utm_medium: 7, email: 'a@b.com', secret: 'x', utm_campaign: 'ok',
    }, NOW);
    expect(out).toEqual({ utm_campaign: 'ok' });
  });

  it('accepts only a bare host as referrer and a path without query', () => {
    const out = sanitizeAcquisition({
      referrer: 'https://evil.com/?email=a@b.com', landing_path: '/daily?utm_source=x#top',
    }, NOW);
    expect(out).toEqual({ landing_path: '/daily' });
    expect(sanitizeAcquisition({ landing_path: 'daily' }, NOW)).toBeNull();
  });

  it('caps strings and strips control characters', () => {
    const out = sanitizeAcquisition({ utm_content: 'a\u0000b\n' + 'c'.repeat(400) }, NOW);
    expect(out.utm_content.startsWith('abc')).toBe(true);
    expect(out.utm_content).toHaveLength(200);
  });

  it('refuses a landed_at that is invalid, too old or in the future', () => {
    expect(sanitizeAcquisition({ landed_at: 'yesterday' }, NOW)).toBeNull();
    expect(sanitizeAcquisition({ landed_at: '2019-12-31T00:00:00Z' }, NOW)).toBeNull();
    expect(sanitizeAcquisition({ landed_at: new Date(NOW + 3 * 86400000).toISOString() }, NOW)).toBeNull();
  });

  it('is null when nothing is left', () => {
    expect(sanitizeAcquisition({}, NOW)).toBeNull();
    expect(sanitizeAcquisition({ utm_source: '   ' }, NOW)).toBeNull();
  });
});

// captureAttribution / getFirstTouch against a fake window. A fresh module
// per test, because the module keeps this page load's touch.
function fakeStorage(initial = {}, { failGet = false, failSet = false } = {}) {
  const map = new Map(Object.entries(initial));
  return {
    map,
    getItem: (k) => { if (failGet) throw new Error('blocked'); return map.has(k) ? map.get(k) : null; },
    setItem: (k, v) => { if (failSet) throw new Error('blocked'); map.set(k, String(v)); },
  };
}

async function load({ search = '', pathname = '/', referrer = '', storage = fakeStorage() } = {}) {
  vi.resetModules();
  const gtag = vi.fn();
  globalThis.window = { location: { search, pathname }, localStorage: storage, gtag };
  globalThis.document = { referrer };
  const mod = await import('../components/utils/attribution.js');
  return { mod, gtag, storage };
}

describe('captureAttribution', () => {
  afterEach(() => {
    delete globalThis.window;
    delete globalThis.document;
    delete process.env.NEXT_PUBLIC_6X;
  });

  it('counts mixed reveals but skips timeouts, restored results and mode switches', async () => {
    const { mod, gtag } = await load({ search: PAID });
    mod.captureAttribution();
    const round = mod.recordAnsweredRound;
    round('soloPlay', 'soloReveal', false);
    round('guess', 'getready', false);
    round('soloReveal', 'soloReveal', true);
    round('getready', 'end', true);
    round('guess', 'soloReveal', true);
    round('soloPlay', 'soloReveal', true);
    round('guess', 'getready', true);
    round('guess', 'end', true);
    round('soloPlay', 'soloReveal', true);
    expect(gtag).not.toHaveBeenCalledWith('event', 'new_player_five_rounds', {});
    round('guess', 'getready', true);
    expect(gtag).toHaveBeenCalledWith('event', 'new_player_five_rounds', {});
  });

  it('counts five answered rounds once for a new guest across reloads and sign-in', async () => {
    const first = await load({ search: PAID });
    first.mod.captureAttribution();
    for (let i = 0; i < 3; i++) first.mod.recordAnsweredRound('soloPlay', 'soloReveal', true);
    first.storage.setItem('onboarding', 'done');
    first.storage.setItem('wg_secret', 'signed-in');
    const next = await load({ storage: first.storage });
    next.mod.captureAttribution();
    next.mod.recordAnsweredRound('soloPlay', 'soloReveal', true);
    expect(next.gtag).not.toHaveBeenCalledWith('event', 'new_player_five_rounds', expect.anything());
    next.mod.recordAnsweredRound('soloPlay', 'soloReveal', true);
    expect(next.gtag).toHaveBeenCalledWith('event', 'new_player_five_rounds', {});
    next.mod.recordAnsweredRound('soloPlay', 'soloReveal', true);
    expect(next.gtag.mock.calls.filter(([cmd]) => cmd === 'event')).toHaveLength(1);
    const later = await load({ storage: first.storage });
    later.mod.captureAttribution();
    for (let i = 0; i < 5; i++) later.mod.recordAnsweredRound('soloPlay', 'soloReveal', true);
    expect(later.gtag.mock.calls.filter(([cmd]) => cmd === 'event')).toHaveLength(0);
  });

  it('counts an organic guest without requiring a signup or click id', async () => {
    const { mod, gtag } = await load();
    mod.captureAttribution();
    for (let i = 0; i < 5; i++) mod.recordAnsweredRound('soloPlay', 'soloReveal', true);
    expect(gtag).toHaveBeenCalledExactlyOnceWith('event', 'new_player_five_rounds', {});
  });

  it.each([{ onboarding: 'done' }, { wg_secret: 'existing' }, { [FIRST_TOUCH_KEY]: '{}' },
    { [LAST_TOUCH_KEY]: '{"gclid":"old"}' }])('does not qualify an existing browser %o', async prior => {
    const { mod, gtag } = await load({ storage: fakeStorage(prior) });
    mod.captureAttribution();
    for (let i = 0; i < 5; i++) mod.recordAnsweredRound('soloPlay', 'soloReveal', true);
    expect(gtag).not.toHaveBeenCalled();
  });

  it('expires the five-round goal after 24 hours even across another landing', async () => {
    const clock = vi.spyOn(Date, 'now').mockReturnValue(NOW);
    try {
      const { mod, gtag } = await load();
      mod.captureAttribution();
      for (let i = 0; i < 4; i++) mod.recordAnsweredRound('soloPlay', 'soloReveal', true);
      clock.mockReturnValue(NOW + 86400000);
      mod.captureAttribution();
      for (let i = 0; i < 5; i++) mod.recordAnsweredRound('soloPlay', 'soloReveal', true);
      expect(gtag).not.toHaveBeenCalled();
    } finally { clock.mockRestore(); }
  });

  it('writes the first touch once and sets the GA4 user properties', async () => {
    const { mod, gtag, storage } = await load({ search: PAID });
    mod.captureAttribution();
    const first = JSON.parse(storage.map.get(FIRST_TOUCH_KEY));
    expect(first.utm_campaign).toBe('search-spain');
    expect(JSON.parse(storage.map.get(LAST_TOUCH_KEY)).gclid).toBe('abc123');
    expect(gtag).toHaveBeenCalledWith('set', 'user_properties', { first_utm_source: 'google', first_utm_campaign: 'search-spain' });
    expect(mod.getFirstTouch().utm_campaign).toBe('search-spain');
  });

  it('counts tagged arrivals once and keeps the signup attribution after a second click', async () => {
    const storage = fakeStorage();
    async function visit(search, type = 'navigate') {
      const { mod, gtag } = await load({ search, storage });
      window.performance = { getEntriesByType: () => [{ type }] };
      mod.captureAttribution();
      return gtag.mock.calls.filter(([cmd]) => cmd === 'event');
    }
    expect(await visit(PAID)).toEqual([['event', 'paid_landing_new', {
      click_id_type: 'gclid', non_interaction: true,
    }]]);
    expect(await visit(PAID, 'reload')).toEqual([]);
    expect(await visit('')).toEqual([]);
    expect(await visit('?utm_source=newsletter')).toEqual([]);
    expect(await visit('?gclid=abc123')).toEqual([]);
    expect(await visit('?gclid=another')).toEqual([['event', 'paid_landing_returning', {
      click_id_type: 'gclid', non_interaction: true,
    }]]);
    expect(await visit(PAID, 'back_forward')).toEqual([]);
    expect(JSON.parse(storage.map.get(FIRST_TOUCH_KEY)).gclid).toBe('abc123');
  });

  it('waits for prerender activation and keeps the original URL across rewrites', async () => {
    const { mod, gtag, storage } = await load({ search: '?gclid=original' });
    document.prerendering = true;
    document.addEventListener = vi.fn();
    mod.captureAttribution();
    expect(storage.map.size).toBe(0);
    expect(gtag).not.toHaveBeenCalled();
    expect(document.addEventListener).toHaveBeenCalledWith('prerenderingchange', expect.any(Function), { once: true });
    window.location.search = '';
    document.prerendering = false;
    document.addEventListener.mock.calls[0][1]();
    expect(mod.getFirstTouch().gclid).toBe('original');
    expect(gtag).toHaveBeenCalledWith('event', 'paid_landing_new', expect.any(Object));
  });

  it('recognizes a prior campaign visit when first-touch storage is missing', async () => {
    const storage = fakeStorage({ [LAST_TOUCH_KEY]: JSON.stringify({ gclid: 'old' }) });
    const { mod, gtag } = await load({ storage, search: '?gclid=different' });
    mod.captureAttribution();
    expect(gtag).toHaveBeenCalledWith('event', 'paid_landing_returning', expect.any(Object));
  });

  it('distinguishes long click IDs while keeping signup fields capped', async () => {
    const prefix = 'x'.repeat(200);
    const first = await load({ search: '?gclid=' + prefix + 'a' });
    first.mod.captureAttribution();
    expect(first.mod.getFirstTouch().gclid).toBe(prefix);
    const next = await load({ storage: first.storage, search: '?gclid=' + prefix + 'b' });
    next.mod.captureAttribution();
    next.mod.captureAttribution();
    expect(next.gtag).toHaveBeenCalledTimes(1);
    expect(next.gtag).toHaveBeenCalledWith('event', 'paid_landing_returning', expect.any(Object));
  });

  it('ignores a bookmarked click already recorded before rollout', async () => {
    const storage = fakeStorage({
      [FIRST_TOUCH_KEY]: JSON.stringify({ landing_path: '/' }),
      [LAST_TOUCH_KEY]: JSON.stringify({ gclid: 'old' }),
    });
    const { mod, gtag } = await load({ search: '?gclid=old', storage });
    mod.captureAttribution();
    expect(gtag).not.toHaveBeenCalled();
  });

  it('allows a later arrival with a shared braid but suppresses an immediate repeat', async () => {
    const clock = vi.spyOn(Date, 'now').mockReturnValue(NOW);
    try {
      const { mod, gtag } = await load({ search: '?gbraid=shared' });
      mod.captureAttribution();
      mod.captureAttribution();
      expect(gtag).toHaveBeenCalledTimes(1);
      clock.mockReturnValue(NOW + 31 * 60 * 1000);
      mod.captureAttribution();
      expect(gtag).toHaveBeenCalledTimes(2);
      expect(gtag).toHaveBeenLastCalledWith('event', 'paid_landing_returning', expect.any(Object));
    } finally {
      clock.mockRestore();
    }
  });

  it.each(['gbraid', 'wbraid'])('recognizes an organic visitor returning via %s', async (key) => {
    const { mod, storage } = await load();
    mod.captureAttribution();
    const next = await load({ storage, search: '?' + key + '=opaque' });
    next.mod.captureAttribution();
    expect(next.gtag).toHaveBeenCalledWith('event', 'paid_landing_returning', {
      click_id_type: key, non_interaction: true,
    });
  });

  it.each([{ onboarding: 'done' }, { wg_secret: 'existing' }])('recognizes pre-tracking browsers %o', async (prior) => {
    const { mod, gtag } = await load({ storage: fakeStorage(prior), search: '?gclid=first' });
    mod.captureAttribution();
    expect(gtag).toHaveBeenCalledWith('event', 'paid_landing_returning', expect.any(Object));
  });

  it('never overwrites the first touch; last touch moves only with campaign data', async () => {
    const storage = fakeStorage();
    const a = await load({ search: '?utm_source=google&utm_campaign=search-us', storage });
    a.mod.captureAttribution();
    const b = await load({ search: '', pathname: '/daily', storage });
    b.mod.captureAttribution();
    expect(JSON.parse(storage.map.get(LAST_TOUCH_KEY)).utm_campaign).toBe('search-us');
    const c = await load({ search: '?utm_source=newsletter&utm_campaign=dec', storage });
    c.mod.captureAttribution();
    expect(JSON.parse(storage.map.get(FIRST_TOUCH_KEY)).utm_campaign).toBe('search-us');
    expect(JSON.parse(storage.map.get(LAST_TOUCH_KEY)).utm_campaign).toBe('dec');
    // The user properties keep naming the FIRST touch.
    expect(c.gtag).toHaveBeenCalledWith('set', 'user_properties', { first_utm_source: 'google', first_utm_campaign: 'search-us' });
  });

  it('an organic first visit records a touch and sets no user properties', async () => {
    const { mod, gtag, storage } = await load({ search: '', referrer: 'https://www.bing.com/' });
    mod.captureAttribution();
    expect(JSON.parse(storage.map.get(FIRST_TOUCH_KEY)).referrer).toBe('www.bing.com');
    expect(storage.map.has(LAST_TOUCH_KEY)).toBe(false);
    expect(gtag).not.toHaveBeenCalled();
  });

  it('blocked storage: no throw, no guessed user properties, the page touch still goes with a signup', async () => {
    const { mod, gtag } = await load({ search: PAID, storage: fakeStorage({}, { failGet: true, failSet: true }) });
    expect(() => mod.captureAttribution()).not.toThrow();
    expect(gtag).not.toHaveBeenCalled();
    expect(mod.getFirstTouch().utm_campaign).toBe('search-spain');
  });

  it('a corrupt stored record is replaced', async () => {
    const storage = fakeStorage({ [FIRST_TOUCH_KEY]: '{not json' });
    const { mod } = await load({ search: PAID, storage });
    mod.captureAttribution();
    expect(JSON.parse(storage.map.get(FIRST_TOUCH_KEY)).utm_source).toBe('google');
  });

  it('does nothing on the 6x build', async () => {
    process.env.NEXT_PUBLIC_6X = 'true';
    const { mod, gtag, storage } = await load({ search: PAID });
    mod.captureAttribution();
    expect(storage.map.size).toBe(0);
    expect(gtag).not.toHaveBeenCalled();
  });
});
