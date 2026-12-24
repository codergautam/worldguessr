import { startAuthentication, startRegistration } from '@simplewebauthn/browser';

// Mod API calls. The unlocked session lives in sessionStorage: it is gone when
// the tab closes.
const KEY = 'wg_mod_session';
export const LOCKED_EVENT = 'wg-mod-locked';

const getToken = () => { try { return sessionStorage.getItem(KEY); } catch { return null; } };

/** fetch() for /api/mod/*: sends the unlocked session, and shows the lock screen when it runs out. */
export async function modFetch(url, init) {
  const token = getToken();
  const res = await fetch(url, { ...init, headers: { ...init.headers, ...(token && { 'X-Mod-Session': token }) } });
  if (res.status === 401) window.dispatchEvent(new Event(LOCKED_EVENT));
  return res;
}

async function passkey(body) {
  const token = getToken();
  const res = await fetch(window.cConfig.apiUrl + '/api/mod/passkey', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token && { 'X-Mod-Session': token }) },
    body: JSON.stringify({ secret: localStorage.getItem('wg_secret'), ...body }),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(json.message || `Request failed (${res.status})`), { status: res.status });
  return json;
}

export const modStatus = () => passkey({ action: 'status' });

const saveToken = ({ token }) => sessionStorage.setItem(KEY, token);

async function finish(action, start) {
  const { options, challengeId } = await passkey({ action: `${action}Options` });
  const response = await start({ optionsJSON: options });
  saveToken(await passkey({ action, challengeId, response }));
}

export const addKey = () => finish('register', startRegistration);
export const unlock = () => finish('login', startAuthentication);

export const startApp = () => passkey({ action: 'appSetup' });
export const addApp = async (challengeId, code) => saveToken(await passkey({ action: 'appAdd', challengeId, code }));
export const unlockWithApp = async (code) => saveToken(await passkey({ action: 'appLogin', code }));
