// Bundles the real web Leaflet map (components/Map.js + components/ResultsMap.js
// + react-leaflet) into ONE self-contained HTML, shipped inside the mobile app so
// the WebView loads it from disk — no server, works offline (tiles aside).
// Run: `node embed/build.mjs`  (re-run when the web map changes).
import esbuild from 'esbuild';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.join(root, 'mobile/src/generated');
const resolveExtensions = ['.tsx', '.ts', '.jsx', '.js', '.mjs', '.json'];

// Shims must win over generic @/ resolution (e.g. @/lib/markerIcons → the
// inlined-PNG shim, NOT the original which fetches /dest-v2.png at runtime).
const SHIMS = {
  'next/dynamic': path.join(root, 'embed/shims/nextDynamic.js'),
  'next/router': path.join(root, 'embed/shims/nextRouter.js'),
  '@/lib/markerIcons': path.join(root, 'embed/shims/markerIcons.js'),
  // Alias form of the relative './utils/audio' shim below — keep both paths
  // covered so a future import-style change can't silently re-bundle the
  // Web Audio engine.
  '@/components/utils/audio': path.join(root, 'embed/shims/audio.js'),
  // customStreetView.js's ONLY npm import (Street View bundle). The real
  // Loader pulls the whole Maps JS API into the WebView just to back a
  // resolvePanoId the host never calls — the host resolves pano ids natively
  // and always supplies one. See the shim for the fail-loud contract.
  '@googlemaps/js-api-loader': path.join(root, 'embed/shims/googleMapsLoader.js'),
};

// A stylesheet reaches this bundle as TEXT (see the `.css` loader below) — it is
// injected into a <style> at runtime by embed/entry.jsx, so whatever is in the
// file ships verbatim inside the HTML string. styles/nameGlow.css is ~50KB, of
// which the overwhelming majority is the design prose that keeps the sku rules
// honest, and none of that belongs in an asset the app loads off disk. Minify on
// the way in: comments and whitespace go, every rule survives. leaflet.css takes
// the same trip and comes out a few KB lighter for free.
const cssMinifyPlugin = {
  name: 'embed-css-minify',
  setup(b) {
    b.onLoad({ filter: /\.css$/ }, async (args) => {
      const src = await fs.promises.readFile(args.path, 'utf8');
      const { code } = await esbuild.transform(src, { loader: 'css', minify: true });
      return { contents: code, loader: 'text' };
    });
  },
};

const resolvePlugin = {
  name: 'embed-resolve',
  setup(b) {
    // components/Map.js pulls the Web Audio SFX engine via a RELATIVE import
    // ('./utils/audio'). Inside the WebView it must be shimmed — otherwise the
    // bundle ships a second audio stack governed by the WebView's own private
    // localStorage volumes, unreachable by the app's sound settings. The shim
    // no-ops everything EXCEPT the pin click, which plays in-page for latency
    // with the host pushing the native volume in (embed/shims/audio.js).
    b.onResolve({ filter: /^\.\.?\/.*utils\/audio$/ }, () => ({
      path: path.join(root, 'embed/shims/audio.js'),
    }));
    b.onResolve({ filter: /^(@\/|next\/dynamic$|next\/router$|@googlemaps\/js-api-loader$)/ }, (args) => {
      if (SHIMS[args.path]) return { path: SHIMS[args.path] };
      if (!args.path.startsWith('@/')) return undefined;
      // Generic '@/x' → repo-root/x with extension resolution.
      const base = path.join(root, args.path.slice(2));
      for (const ext of ['', ...resolveExtensions]) {
        const p = ext ? base + ext : base;
        if (fs.existsSync(p) && fs.statSync(p).isFile()) return { path: p };
      }
      for (const ext of resolveExtensions) {
        const p = path.join(base, 'index' + ext);
        if (fs.existsSync(p)) return { path: p };
      }
      return { path: base };
    });
  },
};

// Files a bundle needs as TEXT although their extension has another loader
// (the quiz embed turns each into a blob URL): `text:<path from the repo root>`.
const textPlugin = {
  name: 'embed-text',
  setup(b) {
    b.onResolve({ filter: /^text:/ }, (args) => ({ path: path.join(root, args.path.slice(5)), namespace: 'embed-text' }));
    b.onLoad({ filter: /.*/, namespace: 'embed-text' }, async (args) => ({
      contents: await fs.promises.readFile(args.path, 'utf8'),
      loader: 'text',
    }));
  },
};

// QUIZ_GLOBE=wg: "maplibre-gl" resolves to lib/quizGlobe/index.js for every
// importer outside lib/quizGlobe, and the style spec that lib/quizGlobe
// evaluates with resolves from maplibre-gl's own dependencies.
const quizGlobeDir = path.join(root, 'lib/quizGlobe');
const quizGlobePlugin = {
  name: 'quiz-globe',
  setup(b) {
    const maplibreDir = path.dirname(fs.realpathSync(path.join(root, 'node_modules/maplibre-gl/package.json')));
    const inside = (importer) => importer.startsWith(quizGlobeDir + path.sep);
    b.onResolve({ filter: /^maplibre-gl$/ }, (args) => (inside(args.importer) ? undefined : { path: path.join(quizGlobeDir, 'index.js') }));
    b.onResolve({ filter: /^@maplibre\/maplibre-gl-style-spec$/ }, (args) => {
      if (!inside(args.importer) || args.resolveDir === maplibreDir) return undefined;
      return b.resolve(args.path, { kind: args.kind, resolveDir: maplibreDir });
    });
  },
};

// One esbuild config shared by every bundle — only the entry differs.
async function buildBundle({ entry, head = '', out, exportName, maps }) {
  const result = await esbuild.build({
    entryPoints: [path.join(root, entry)],
    bundle: true,
    write: false,
    format: 'iife',
    platform: 'browser',
    target: ['es2019'],
    minify: true,
    jsx: 'automatic',
    resolveExtensions,
    define: {
      'process.env.NODE_ENV': '"production"',
      'process.env.NEXT_PUBLIC_BASE_PATH': '""',
      'process.env.NEXT_PUBLIC_COOLMATH': '""',
      // Catch-all AFTER the specific keys (longest match wins): any OTHER
      // process.env.X in the web graph becomes ({}).X → undefined, instead of a
      // bare `process` reference that throws ReferenceError at eval inside the
      // WebView (no Node globals there) and kills the whole bundle before it
      // can signal ready — the host then waits out READY_TIMEOUT_MS and falls
      // back to the native LeafletMap (July 13: process.env.NEXT_PUBLIC_POKI in
      // lib/basePath.js did exactly this on the next rebuild).
      'process.env': '{}',
    },
    loader: {
      // The web codebase (Map.js, ResultsMap.js, countryFlag.js, …) writes JSX in
      // .js files — Next/babel allows it, esbuild must be told.
      '.js': 'jsx',
      '.png': 'dataurl',
      '.webp': 'dataurl',
      '.jpg': 'dataurl',
      '.jpeg': 'dataurl',
      '.gif': 'dataurl',
      '.svg': 'dataurl',
      // pin.mp3 (~3KB) inlined for the shim's Web Audio pin click — the one
      // sound that plays INSIDE the WebView (latency; see embed/shims/audio.js).
      '.mp3': 'dataurl',
      // Bundle quiz fonts so the page never waits on the site.
      '.woff2': 'dataurl',
      '.css': 'text',
    },
    plugins: [textPlugin, resolvePlugin, cssMinifyPlugin, ...(process.env.QUIZ_GLOBE === 'wg' ? [quizGlobePlugin] : [])],
    logLevel: 'info',
  });

  const js = result.outputFiles.map((f) => f.text).join('\n');
  const header =
    '<!DOCTYPE html><html><head><meta charset="utf-8"/>' +
    '<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover"/>' +
    head +
    '</head><body><div id="root"></div>';
  const html = (maps ? '' : header) + '<script>' + js + '</script></body></html>';

  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(
    path.join(outDir, out),
    '// AUTO-GENERATED by embed/build.mjs — do not edit. Run `node embed/build.mjs` to regenerate.\n' +
      '/* eslint-disable */\n' +
      (maps ? `export const QUIZ_HEADER = ${JSON.stringify(header)};\nexport const QUIZ_MAPS: Record<string, string> = ${JSON.stringify(maps)};\n` : '') +
      `export const ${exportName} = ` +
      JSON.stringify(html) +
      ';\n',
  );
  console.log(`Wrote mobile/src/generated/${out} (${(html.length / 1024).toFixed(0)} KB)`);
}

// `node embed/build.mjs` builds every bundle; `node embed/build.mjs quiz` (or
// `map`, `sv`) builds only the named ones, so one surface can be regenerated
// without touching the others' committed output.
const only = process.argv.slice(2);
const wanted = (name) => !only.length || only.includes(name);

// Leaflet map bundle (unchanged output path/name/content).
if (wanted('map')) await buildBundle({
  entry: 'embed/entry.jsx',
  // App main font (Lexend) for Leaflet tooltips/controls — see the .leaflet-container
  // rule in embed/entry.jsx. Network-loaded (the map needs network for tiles anyway);
  // falls back to system sans-serif offline.
  head:
    '<link rel="preconnect" href="https://fonts.googleapis.com"/>' +
    '<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin/>' +
    '<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Lexend:wght@400;500;600;700&display=swap"/>',
  out: 'embedHtml.ts',
  exportName: 'EMBED_HTML',
});

// Street View bundle: the REAL components/streetview/customStreetView.js (web's
// No Move / NMPZ renderer) behind embed/svEntry.jsx. No font link — the compass
// is pure SVG and the attribution line pins Arial; this surface must paint fast.
if (wanted('sv')) await buildBundle({
  entry: 'embed/svEntry.jsx',
  out: 'svEmbedHtml.ts',
  exportName: 'SV_EMBED_HTML',
});

// Quiz bundle: the kit's round screens (@mapfinder/quiz-kit, the MapLibre
// globe) behind embed/quizEntry.jsx. The mobile hub is native; this is a run.
if (wanted('quiz')) {
  // Keep maps separate so a solo WebView only receives the selected geography.
  const modes = path.join(root, 'public/modes');
  const maps = {};
  for (const file of ['countries.json', 'shapes.json', ...fs.readdirSync(path.join(modes, 'states'))
    .filter(name => /^[a-z]{2}\.json$/.test(name)).sort().map(name => 'states/' + name)]) {
    const id = file.startsWith('states/') ? path.basename(file, '.json').toUpperCase() : path.basename(file, '.json');
    const data = fs.readFileSync(path.join(modes, file), 'utf8').replaceAll('<', '\\u003c');
    maps[id] = `<script type="application/json" id="map-${id}">${data}</script>`;
  }
  await buildBundle({
    entry: 'embed/quizEntry.jsx',
    out: 'quizEmbedHtml.ts',
    exportName: 'QUIZ_EMBED_HTML',
    maps,
  });
}
