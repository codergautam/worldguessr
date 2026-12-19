import config from '@/clientConfig';

// Profile graph data (/api/userProgression), shared by the tabs of one open
// profile so switching between Profile and ELO does not refetch. The account
// modal and the public profile clear it when they close, so the next open
// includes the games played since.
const cache = new Map();

// Multiplayer results arrive before the server writes the game into the
// player's history (ws Game.js sendStatsSaved). A profile opened in between
// waits for the server's statsSaved message instead of drawing its graphs
// without the game. The timeout only covers a lost message.
const SAVE_WAIT_MS = 10000;
let pendingSave = null;

export function clearProgressionCache() {
    cache.clear();
}

// Called when a multiplayer game this client is in reaches its end state.
export function markStatsPending() {
    if (pendingSave) return;
    let resolve;
    const promise = new Promise(r => { resolve = r; });
    const timer = setTimeout(() => {
        if (pendingSave?.promise === promise) pendingSave = null;
        resolve();
    }, SAVE_WAIT_MS);
    pendingSave = { promise, resolve, timer };
}

// Called on the server's statsSaved message.
export function markStatsSaved() {
    // Requests that waited for this save already include the game.
    const saved = pendingSave?.promise;
    for (const [key, entry] of cache) {
        if (!saved || entry.waitedFor !== saved) cache.delete(key);
    }
    if (!pendingSave) return;
    clearTimeout(pendingSave.timer);
    pendingSave.resolve();
    pendingSave = null;
}

// One request per profile while its view is open.
export function loadProgression(cacheKey, body) {
    const apiUrl = window.cConfig?.apiUrl || config()?.apiUrl;
    if (!apiUrl) return null;

    const cached = cache.get(cacheKey);
    if (cached) return cached.request;

    const waitedFor = pendingSave?.promise;
    const request = Promise.resolve(waitedFor).then(() => fetch(apiUrl + '/api/userProgression', {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
    })).then(async (response) => {
        if (response.ok) return response.json();
        console.error('Failed to fetch user progression', response.status, await response.text());
        throw new Error('userProgression failed');
    });
    const entry = { request, waitedFor };
    cache.set(cacheKey, entry);
    request.then(data => { entry.data = data; }, () => {
        if (cache.get(cacheKey) === entry) cache.delete(cacheKey);
    });
    return request;
}

export function cachedProgression(cacheKey) {
    return cache.get(cacheKey)?.data || null;
}
