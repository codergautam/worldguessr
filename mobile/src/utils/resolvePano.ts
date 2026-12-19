// Keyless lat/lng -> pano id lookup for the in-house Street View renderer.
//
// The original endpoint, GeoPhotoService.SingleImageSearch (JSONP GET), was
// turned down by Google: as of Nov 9 2026 every call answered "is
// decommissioned and turned down", so resolution failed on every No Move round
// and the wrapper fell back to the frozen Google embed. Players saw No Move
// behave exactly like NMPZ. This is the gRPC-web call the Maps JS client makes
// today. Same field layout as the old pb string, so the pano id still sits at
// json[1][1][1]; a miss is [[5,"generic","Search returned no images."]].
// Two-stage radius mirrors the web resolver's 50m-then-1000m net
// (customStreetView.js resolvePanoId).
const RPC_URL =
  'https://maps.googleapis.com/$rpc/google.internal.maps.mapsjs.v1.MapsJsInternalService/SingleImageSearch';

export function singleImageSearchRequest(lat: number, lng: number, radius: number) {
  const body = JSON.stringify([
    ['apiv3', null, null, null, 'US', null, null, null, null, null, [[0]]],
    [[null, null, lat, lng], radius],
    [null, ['en', 'US'], null, null, null, null, null, null, [2], null, [[[2, true, 2]]]],
    [[1, 2, 3, 4, 8, 6]],
  ]);
  return {
    url: RPC_URL,
    init: { method: 'POST', headers: { 'Content-Type': 'application/json+protobuf' }, body },
  };
}

export function parsePanoId(text: string): string | null {
  try {
    const id = JSON.parse(text)?.[1]?.[1]?.[1];
    return typeof id === 'string' && id ? id : null;
  } catch {
    return null;
  }
}

const ATTEMPT_MS = 4000;

// One lookup, bounded end to end: the headers AND the body share one deadline
// (a body that stalls after the headers would otherwise hang the round on its
// loading cover forever, and the caller caches this promise). The request is
// aborted at the deadline so it stops using the connection. The race also
// settles if a platform ignores the abort.
async function searchOnce(lat: number, long: number, radius: number): Promise<string | null> {
  const { url, init } = singleImageSearchRequest(lat, long, radius);
  const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, rej) => {
    timer = setTimeout(() => {
      ctrl?.abort();
      rej(new Error('timeout'));
    }, ATTEMPT_MS);
  });
  try {
    const lookup = (async () => {
      const res = await fetch(url, { ...init, signal: ctrl?.signal });
      return parsePanoId(await res.text());
    })();
    lookup.catch(() => {}); // a late rejection after the deadline won must not go unhandled
    return await Promise.race([lookup, deadline]);
  } finally {
    clearTimeout(timer);
  }
}

export async function resolvePanoNative(lat: number, long: number): Promise<string | null> {
  for (const radius of [50, 1000]) {
    try {
      const id = await searchOnce(lat, long, radius);
      if (id) return id;
    } catch {
      // timeout, abort or network error: fall through to the wider radius / null
    }
  }
  return null;
}
