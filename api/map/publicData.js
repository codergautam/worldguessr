import { getServerSecret } from "../../components/auth/serverAuth.js";
import officialCountryMaps from "../../public/officialCountryMaps.json" with { type: "json" };
import Map from "../../models/Map.js";
import User from "../../models/User.js";
import msToTime from "../../components/msToTime.js";
import { liveLocations } from "../../serverUtils/deadLocations.js";

export default async function handler(req, res) {
  // Per-user response (hearted flag, creator/staff visibility of unaccepted
  // maps) — must never be held by a shared cache (Cloudflare edge) or the
  // browser. The secret rides outside the URL, so an edge cache would serve
  // one user's personalized payload to everyone on the same URL.
  res.set('Cache-Control', 'private, no-store');
  const slug = req.query.slug;
  const secret = await getServerSecret(req);
  const session = {};
  if(secret) {
    await User.findOne({ secret }).select("secret staff hearted_maps").then((user) => {
      if (!user) return;
      session.token = { secret, staff: user.staff };
      session.hearted_maps = user?.hearted_maps;
    });
  }

  // Check if map is an official country map
  const cntryMap = Object.values(officialCountryMaps).find(map => map.slug === slug);
  if (cntryMap) {
    // Static repo JSON, identical for everyone, changes only on deploy —
    // safe to cache publicly (overrides the per-user default set above).
    res.set('Cache-Control', 'public, max-age=3600');
    return res.json({
      mapData: {
        ...cntryMap,
        description_short: cntryMap.shortDescription,
        description_long: cntryMap.longDescription,
        created_by: "WorldGuessr",
        // Not an account, so there is nothing equipped. Stated rather than
        // omitted: the client reads this field on every map.
        created_by_glow: null,
        in_review: false,
        rejected: false
      }
    });
  }

  // If map is not official, check user-created maps
  // Named cache key so map create/edit/delete/review can clear it instantly
  // (syncedClearCache). The old keyless .cache(10000) hashed the query into an
  // unclearable key — the map page served stale locations/counts for ~2h47m
  // after every edit, which creators read as "my new locations never save".
  const map = await Map.findOne({ slug })
    .select({ 'data': { $slice: 5 } }) // Slice the data to limit to 5 items - REDUCED FROM 5000 TO REDUCE SERVER OVERHEAD
    .lean().cache(10000, 'mapPublicData_'+slug);

  if (!map) {
    return res.status(404).json({ message: 'Map not found' });
  }


  // if map.created_at is string, convert to Date
  if (typeof map.created_at === 'string') {
    map.created_at = new Date(map.created_at);
  }
  const locationcnt = map?.locationsCnt;

  const authorId = map.created_by;
  const authorUser = await User.findById(authorId).lean();
  const authorSecret = authorUser?.secret;
  const staff = session?.token?.staff;

  const isCreatorOrStaff = session.token && (authorSecret === session.token.secret || staff);

  if ((!map.accepted || map.tooFewLocs) && !isCreatorOrStaff) {
    return res.status(404).json({ message: 'Map not accepted or no permission to view' });
  }

  // Don't mutate the cached object - create a new response object
  const hearted = session.hearted_maps ? session.hearted_maps.has(map._id.toString()) : false;
  const responseData = {
    ...map,
    data: liveLocations(map),
    deadLocs: undefined,
    created_by: authorUser?.username,
    // The author document is already loaded above (for the creator/staff
    // permission check), so the glow costs nothing extra here.
    created_by_glow: authorUser?.cosmetics?.equipped?.nameGlow || null,
    created_at: msToTime(Date.now() - map.created_at),
    locationcnt: locationcnt,
    hearted
  };

  return res.json({
    mapData: responseData
  });
}