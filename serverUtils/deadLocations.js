// Community map locations with no Street View imagery show a black screen.
// The nightly deadMapLocations job (cron.js) finds them and stores their keys
// in map.deadLocs. The routes that hand out locations filter through
// liveLocations, and map.data itself is never changed.

import mapConst from '../components/maps/mapConst.js';

const RPC_URL = 'https://maps.googleapis.com/$rpc/google.internal.maps.mapsjs.v1.MapsJsInternalService/SingleImageSearch';
// The Maps embed the game uses shows the nearest imagery within 50m, official
// or user-uploaded, and black when there is none.
const EMBED_RADIUS_M = 50;
const ATTEMPTS = 3;
const TIMEOUT_MS = 8000;

export const locationKey = (loc) => `${loc?.lat},${loc?.lng}`;

/** The map's locations without the known dead ones, or all of them when every one is dead. */
export function liveLocations(map) {
  if (!map.deadLocs?.length) return map.data;
  const dead = new Set(map.deadLocs);
  // Comparing latitudes first avoids building a key for every location, which
  // takes 25ms on the largest maps while a party is starting.
  const deadLats = new Set(map.deadLocs.map(parseFloat));
  const live = map.data.filter((loc) =>
    (typeof loc?.lat === 'number' && !deadLats.has(loc.lat)) || !dead.has(locationKey(loc)));
  return live.length ? live : map.data;
}

/** True when too few locations still have imagery for the map to be worth playing. */
export function hasTooFewLocations({ data, deadLocs }) {
  const dead = new Set(deadLocs);
  return data.filter((loc) => !dead.has(locationKey(loc))).length < mapConst.MIN_LOCATIONS;
}

/** Filter for the maps that players can find. Creators always see their own. */
export const LISTED_MAPS = { accepted: true, tooFewLocs: { $ne: true } };

/** true: has imagery. false: Google says there is none. null: no usable answer. */
export async function hasStreetView(lat, lng, retryDelayMs = 500) {
  const body = JSON.stringify([
    ['apiv3', null, null, null, 'US', null, null, null, null, null, [[0]]],
    [[null, null, lat, lng], EMBED_RADIUS_M],
    [null, ['en', 'US'], null, null, null, null, null, null, [2], null, [[[2, true, 2], [10, true, 2]]]],
    [[1, 2, 3, 4, 8, 6]],
  ]);
  for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
    try {
      const res = await fetch(RPC_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json+protobuf' },
        body,
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      const json = await res.json();
      if (json?.[1]?.[1]?.[1]) return true;
      if (res.ok && json?.[0]?.[0] === 5) return false;
    } catch (e) {
      // Timeout, network error or a non-JSON body: retry.
    }
    if (attempt < ATTEMPTS) await new Promise((r) => setTimeout(r, retryDelayMs * attempt));
  }
  return null;
}

// Times Square always has imagery. Any other answer means the lookup itself is
// broken, and its "no imagery" answers cannot be trusted.
export async function assertLookupWorks(lookup) {
  if (await lookup(40.758, -73.9855) !== true) throw new Error('Street View lookup is not answering correctly');
}

/**
 * Keys of the dead locations in `data`. A location that gets no usable answer
 * keeps its previous verdict. Throws when the lookup stops working, so a
 * Google change can never mark a whole map dead.
 */
export async function findDeadLocations(data, previous = [], { lookup = hasStreetView, concurrency = 20 } = {}) {
  const known = new Set(previous);
  const keys = [...new Set(data.map(locationKey))];
  const dead = [];
  let unanswered = 0;
  let next = 0;
  const worker = async () => {
    while (next < keys.length) {
      const key = keys[next++];
      const [lat, lng] = key.split(',').map(Number);
      const valid = Math.abs(lat) <= 90 && Math.abs(lng) <= 180;
      const found = valid ? await lookup(lat, lng) : false;
      if (found === null) unanswered++;
      if (found === false || (found === null && known.has(key))) dead.push(key);
    }
  };
  await Promise.all(Array.from({ length: concurrency }, worker));
  if (dead.length || unanswered) await assertLookupWorks(lookup);
  return dead;
}
