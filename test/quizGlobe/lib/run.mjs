// Shared CLI plumbing: which two builds to compare, output folders, browser launch.
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { chromium, CHROMIUM_ARGS } from "./pw.mjs";

export const HERE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export function args(argv = process.argv.slice(2)) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--")) {
      const [k, v] = a.slice(2).split("=");
      out[k] = v !== undefined ? v : argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[++i] : true;
    } else out._.push(a);
  }
  return out;
}

export function built(variant) {
  try {
    return JSON.parse(fs.readFileSync(path.join(HERE, "out", variant, "meta.json"), "utf8")).ok === true;
  } catch {
    return false;
  }
}

// --a/--b pick the builds; by default stock vs engine when the engine build
// exists, else stock vs stock (the harness's own determinism check).
export function pair(opts) {
  const a = opts.a || "stock";
  const b = opts.b || (built("engine") ? "engine" : "stock");
  for (const v of [a, b]) if (!built(v)) throw new Error(`build "${v}" missing: run node test/quizGlobe/build.mjs ${v}`);
  return [a, b];
}

export function resultsDir(kind, a, b) {
  const dir = path.join(HERE, "out", "results", `${kind}-${a}-vs-${b}`);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function launch(opts = {}) {
  return chromium.launch({ args: CHROMIUM_ARGS, ...opts });
}
