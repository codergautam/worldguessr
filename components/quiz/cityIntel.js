// The capitals result card's photo, from Wikipedia's page summary (a public,
// CORS-open endpoint; one request per city, cached for the session). Offline
// or blocked, the card simply shows no photo, as MapFinder's does. WG never
// calls MapFinder's own API.
const intelCache = new Map();
export function cityIntel({ capital, country }) {
  const key = `${capital}|${country}`;
  if (!intelCache.has(key)) {
    intelCache.set(key, (async () => {
      for (const title of [capital, `${capital}, ${country}`]) {
        try {
          const r = await fetch(`https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title)}`, { headers: { accept: 'application/json' } });
          if (!r.ok) continue;
          const j = await r.json();
          if (j.type !== 'standard' || !j.thumbnail?.source) continue;
          // The card names the city as the game does ("Moroni"), not as Wikipedia
          // disambiguates it ("Moroni, Comoros").
          return { title: capital, image: j.thumbnail.source };
        } catch {}
      }
      return null;
    })());
  }
  return intelCache.get(key);
}
