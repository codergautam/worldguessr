// Where a visitor came from, for paid-campaign profitability.
//
// On every page load (pages/_app.js, before hydration, so no URL rewrite can
// drop the params first) captureAttribution() reads the campaign params, the
// referrer host and the landing path, and stores:
//   - a FIRST-touch record, written once and never overwritten;
//   - a LAST-touch record, overwritten only by a URL that carries utm_* or a
//     click id (an organic page load never replaces a paid touch).
// The first touch goes with account creation (LoginModal -> api/emailVerify,
// SetUsernameModal -> api/setName) and lands on User.acquisition once.
//
// No PII: the referrer is kept as a host name only and the landing path
// without its query string. Not on the 6x (Playgama) build: no GA4 there, and
// its moderation wants player data in Bridge storage only.
//
// Dependency-free on purpose: api/setName.js and api/emailVerify.js import
// sanitizeAcquisition from here under plain Node ESM.

export const CAMPAIGN_KEYS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content'];
export const CLICK_ID_KEYS = ['gclid', 'gbraid', 'wbraid'];
export const ATTRIBUTION_KEYS = [...CAMPAIGN_KEYS, ...CLICK_ID_KEYS];

export const FIRST_TOUCH_KEY = 'wg_first_touch';
export const LAST_TOUCH_KEY = 'wg_last_touch';

const MAX_VALUE = 200;
const MAX_PATH = 200;
// GA4 user property values are cut at 36 characters.
const MAX_USER_PROPERTY = 36;
const HOST_RE = /^[a-z0-9.-]{1,253}$/;
// eslint-disable-next-line no-control-regex
const CONTROL_RE = /[\u0000-\u001f\u007f]/g;
const EARLIEST_LANDING = Date.UTC(2020, 0, 1);
const DAY_MS = 24 * 60 * 60 * 1000;

function cleanValue(v) {
  if (typeof v !== 'string') return '';
  return v.replace(CONTROL_RE, '').trim().slice(0, MAX_VALUE);
}

function cleanPath(p) {
  if (typeof p !== 'string') return '';
  const path = p.split(/[?#]/)[0].replace(CONTROL_RE, '').slice(0, MAX_PATH);
  return path.startsWith('/') ? path : '';
}

function referrerHost(referrer) {
  if (typeof referrer !== 'string' || !referrer) return '';
  try {
    const host = new URL(referrer).hostname.toLowerCase();
    return HOST_RE.test(host) ? host : '';
  } catch (e) {
    return '';
  }
}

// The touch a page load represents. Pure: test/attribution.test.js.
export function touchFromLocation(search, pathname, referrer, now) {
  const params = new URLSearchParams(search || '');
  const touch = {};
  for (const key of ATTRIBUTION_KEYS) {
    const v = cleanValue(params.get(key));
    if (v) touch[key] = v;
  }
  const host = referrerHost(referrer);
  if (host) touch.referrer = host;
  touch.landing_path = cleanPath(pathname) || '/';
  touch.landed_at = new Date(now).toISOString();
  return touch;
}

export function hasCampaignData(touch) {
  return !!touch && ATTRIBUTION_KEYS.some((key) => touch[key]);
}

// The GA4 user properties a first touch sets (only the ones it has).
export function firstTouchUserProperties(first) {
  const props = {};
  if (first?.utm_source) props.first_utm_source = String(first.utm_source).slice(0, MAX_USER_PROPERTY);
  if (first?.utm_campaign) props.first_utm_campaign = String(first.utm_campaign).slice(0, MAX_USER_PROPERTY);
  return props;
}

// "?utm_source=...&gclid=..." with only the attribution params of `search`
// (in ATTRIBUTION_KEYS order), or "" when it has none. For in-app pushState
// URLs (home.js daily navigation): Playwire reads the campaign from the URL
// when RAMP boots, and on a phone that can be after the first tap.
export function attributionQuery(search) {
  try {
    const params = new URLSearchParams(search || '');
    const kept = new URLSearchParams();
    for (const key of ATTRIBUTION_KEYS) {
      const v = params.get(key);
      if (v) kept.set(key, v);
    }
    const qs = kept.toString();
    return qs ? `?${qs}` : '';
  } catch (e) {
    return '';
  }
}

function readTouch(key) {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(key) || 'null');
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch (e) {
    return null;
  }
}

function writeTouch(key, touch) {
  try {
    window.localStorage.setItem(key, JSON.stringify(touch));
    return true;
  } catch (e) {
    return false;
  }
}

// This page load's touch, for a browser that refuses storage: the best first
// touch an account created in this session can carry.
let pageTouch = null;

export function captureAttribution() {
  if (typeof window === 'undefined' || process.env.NEXT_PUBLIC_6X === 'true') return;
  let touch;
  try {
    touch = touchFromLocation(window.location.search, window.location.pathname, document.referrer, Date.now());
  } catch (e) {
    return;
  }
  pageTouch = touch;
  let first = readTouch(FIRST_TOUCH_KEY);
  if (!first) {
    // No storage, no record: then also no user properties, because GA4 keeps
    // the LAST value set and a guess would overwrite the real first touch.
    if (!writeTouch(FIRST_TOUCH_KEY, touch)) return;
    first = touch;
  }
  if (hasCampaignData(touch)) writeTouch(LAST_TOUCH_KEY, touch);
  const props = firstTouchUserProperties(first);
  if (Object.keys(props).length && typeof window.gtag === 'function') {
    try { window.gtag('set', 'user_properties', props); } catch (e) { /* analytics only */ }
  }
}

// The record to send with account creation, or null.
export function getFirstTouch() {
  if (typeof window === 'undefined') return null;
  return readTouch(FIRST_TOUCH_KEY) || pageTouch;
}

// Server side: the client's record reduced to known keys, strings capped,
// the referrer a bare host, the path without a query, landed_at a sane Date.
// null when nothing is left. The client is not trusted.
export function sanitizeAcquisition(input, now = Date.now()) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  const out = {};
  for (const key of ATTRIBUTION_KEYS) {
    const v = cleanValue(input[key]);
    if (v) out[key] = v;
  }
  const host = typeof input.referrer === 'string' ? input.referrer.trim().toLowerCase() : '';
  if (HOST_RE.test(host)) out.referrer = host;
  const path = cleanPath(input.landing_path);
  if (path) out.landing_path = path;
  const landed = typeof input.landed_at === 'string' ? Date.parse(input.landed_at) : NaN;
  if (Number.isFinite(landed) && landed >= EARLIEST_LANDING && landed <= now + DAY_MS) {
    out.landed_at = new Date(landed);
  }
  return Object.keys(out).length ? out : null;
}
