// Natural Earth 1:50m admin-0 countries (public domain), used by the quiz
// generators for accurate areas and silhouettes. public/genBorders.json cannot
// do that job: 54 of the pool's countries are 5 to 30 vertex blobs there
// (Australia has 14, Iceland and New Zealand 5), fine for random-location
// sampling and for generous polygon scoring, useless as a shape to recognise.
//
// The file (3 MB) is cached in the OS temp dir, never committed.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const URL = 'https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_50m_admin_0_countries.geojson';
const CACHE = path.join(os.tmpdir(), 'worldguessr-ne', 'ne_50m_admin_0_countries.geojson');

async function cached(url, file) {
  if (!fs.existsSync(file)) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    console.log(`[naturalEarth] downloading ${url}`);
    const res = await fetch(url);
    if (!res.ok) throw new Error(`Natural Earth download failed: ${res.status}`);
    fs.writeFileSync(file, Buffer.from(await res.arrayBuffer()));
  }
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

export const loadNaturalEarth = () => cached(URL, CACHE);

// Natural Earth 1:10m admin-0 countries (~24 MB): the globe's drawn and
// clicked outlines (buildGlobeCountries.mjs). At 1:50m the coasts drift a
// kilometre or more off the satellite photo once the quiz zooms in.
const URL_10M = 'https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_10m_admin_0_countries.geojson';
const CACHE_10M = path.join(os.tmpdir(), 'worldguessr-ne', 'ne_10m_admin_0_countries.geojson');

export const loadNaturalEarth10m = () => cached(URL_10M, CACHE_10M);

// Natural Earth 1:10m marine areas (1.7 MB): the named seas, for the sea
// features of the globe (seas.mjs). The 1:50m file has no Sea of Azov.
const MARINE_URL = 'https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_10m_geography_marine_polys.geojson';
const MARINE_CACHE = path.join(os.tmpdir(), 'worldguessr-ne', 'ne_10m_geography_marine_polys.geojson');

export const loadNaturalEarthMarine = () => cached(MARINE_URL, MARINE_CACHE);

// Natural Earth 1:10m admin-1 states and provinces, the version without the
// large lakes: the boards of the States quiz (buildStates.mjs). The plain
// version runs each state out to its border in the water, so Michigan and
// Ontario would cover half of the Great Lakes. Neighbouring states share
// exact vertices in this file, which lets the build give both sides one
// simplified border.
const ADMIN1_URL = 'https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_10m_admin_1_states_provinces_lakes.geojson';
const ADMIN1_CACHE = path.join(os.tmpdir(), 'worldguessr-ne', 'admin1', 'ne_10m_admin_1_states_provinces_lakes.geojson');

export const loadNaturalEarthAdmin1 = () => cached(ADMIN1_URL, ADMIN1_CACHE);

// code -> [feature]. ISO_A2_EH is the corrected code (ISO_A2 is "-99" for
// France, Norway and Kosovo in this dataset).
export function neFeaturesByCode(geojson) {
  const by = new Map();
  for (const f of geojson.features) {
    const code = f.properties?.ISO_A2_EH;
    if (!code || code === '-99') continue;
    if (!by.has(code)) by.set(code, []);
    by.get(code).push(f);
  }
  return by;
}
