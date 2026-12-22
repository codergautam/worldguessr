import Game from '../models/Game.js';
import Map from '../models/Map.js';
import countries from '../public/countries.json' with { type: 'json' };
import { assertLookupWorks, findDeadLocations, hasStreetView, hasTooFewLocations } from './deadLocations.js';
import { clearMapCaches } from './mapCache.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const RECHECK_MS = 30 * DAY_MS;
// Lookups per night, about 50 minutes at the default concurrency. Half is
// reserved for maps that were just played, the rest works through every other
// map. Smallest maps go first: one dead spot hurts most there, and a few giant
// maps would otherwise use up the night.
const NIGHTLY_LOOKUPS = 500000;

/** Slugs and names of the community maps played in the last day. */
async function playedMaps(now) {
  // Parties store the map's slug in settings.location, singleplayer its name.
  const played = new Set();
  const games = Game.find(
    { gameType: { $in: ['singleplayer', 'private_multiplayer'] }, createdAt: { $gte: new Date(now - DAY_MS) } },
    { 'settings.location': 1 },
  ).lean().cursor();
  for await (const game of games) {
    const location = game.settings?.location;
    if (location && location !== 'all' && !countries.includes(location)) played.add(location);
  }
  return played;
}

/** Check community maps that are new, edited, or due a recheck because they are being played or hidden. */
export async function checkMapLocations({ lookup = hasStreetView, budget = NIGHTLY_LOOKUPS, now = Date.now() } = {}) {
  await assertLookupWorks(lookup);

  const played = await playedMaps(now);
  const maps = await Map.find({ $or: [
    { panoCheckedAt: null },
    { panoCheckedAt: { $lt: new Date(now - RECHECK_MS) } },
    { $expr: { $gt: ['$lastUpdated', '$panoCheckedAt'] } },
  ] }).select('slug name locationsCnt lastUpdated panoCheckedAt tooFewLocs').lean();
  // Sorted here because a database sort would carry every map's full location list.
  maps.sort((a, b) => a.locationsCnt - b.locationsCnt);

  const isPlayed = (map) => played.has(map.slug) || played.has(map.name);
  const recent = maps.filter(isPlayed);
  const others = maps.filter((map) => !isPlayed(map)
    && (!map.panoCheckedAt || map.lastUpdated > map.panoCheckedAt || map.tooFewLocs));

  const result = { due: recent.length + others.length, checked: 0, withDead: 0, dead: 0, hidden: 0 };
  const checkAll = async (list, allowance) => {
    for (const { _id, slug, locationsCnt } of list) {
      if (locationsCnt > allowance) continue;
      const panoCheckedAt = new Date();
      const map = await Map.findById(_id).select('data deadLocs lastUpdated').lean();
      if (!Array.isArray(map?.data)) continue;
      allowance -= map.data.length;

      const previous = map.deadLocs || [];
      const deadLocs = await findDeadLocations(map.data, previous, { lookup });
      const tooFewLocs = hasTooFewLocations({ data: map.data, deadLocs });
      // Matching lastUpdated leaves a map edited during the check for the next run.
      const saved = await Map.updateOne({ _id, lastUpdated: map.lastUpdated ?? null }, { $set: { deadLocs, tooFewLocs, panoCheckedAt } });
      if (!saved.matchedCount) continue;
      if (deadLocs.length !== previous.length || deadLocs.some((key) => !previous.includes(key))) clearMapCaches(slug);

      result.checked++;
      result.dead += deadLocs.length;
      if (deadLocs.length) result.withDead++;
      if (tooFewLocs) result.hidden++;
    }
    return allowance;
  };
  const unused = await checkAll(recent, budget / 2);
  await checkAll(others, budget / 2 + unused);
  return result;
}
