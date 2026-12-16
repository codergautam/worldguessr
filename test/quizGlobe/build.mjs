// Builds the real quiz page (`node embed/build.mjs quiz`) into
// test/quizGlobe/out/<variant>/ for the harness: "stock" as shipped, "engine"
// with QUIZ_GLOBE=wg (maplibre-gl aliased to lib/quizGlobe). The committed
// mobile/src/generated/quizEmbedHtml.ts is never written (lib/redirect.mjs).
//
//   node test/quizGlobe/build.mjs            # both variants
//   node test/quizGlobe/build.mjs stock      # one variant
import { spawnSync } from "child_process";
import crypto from "crypto";
import fs from "fs";
import path from "path";
import { fileURLToPath, pathToFileURL } from "url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../..");
const VARIANTS = { stock: {}, engine: { QUIZ_GLOBE: "wg" } };

export function outDir(variant) {
  return path.join(here, "out", variant);
}

// The generated module is three JSON string constants; read them back.
export function readBuild(variant) {
  const file = path.join(outDir(variant), "quizEmbedHtml.ts");
  const src = fs.readFileSync(file, "utf8");
  const grab = (name) => {
    const m = new RegExp(`export const ${name}(?::[^=]+)? = (.*);\\n`).exec(src);
    if (!m) throw new Error(`${name} not found in ${file}`);
    return JSON.parse(m[1]);
  };
  return { header: grab("QUIZ_HEADER"), maps: grab("QUIZ_MAPS"), html: grab("QUIZ_EMBED_HTML") };
}

export function buildVariant(variant) {
  const env = VARIANTS[variant];
  if (!env) throw new Error(`unknown variant ${variant}`);
  if (variant === "engine") {
    const buildSrc = fs.readFileSync(path.join(root, "embed/build.mjs"), "utf8");
    if (!buildSrc.includes("QUIZ_GLOBE")) return { variant, ok: false, reason: "embed/build.mjs does not read QUIZ_GLOBE yet" };
    if (!fs.existsSync(path.join(root, "lib/quizGlobe/index.js"))) return { variant, ok: false, reason: "lib/quizGlobe/index.js does not exist yet" };
  }
  const dir = outDir(variant);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  const t0 = Date.now();
  const res = spawnSync(process.execPath, ["--import", pathToFileURL(path.join(here, "lib/redirect.mjs")).href, "embed/build.mjs", "quiz"], {
    cwd: root,
    env: { ...process.env, QUIZ_GLOBE: "", ...env, QG_OUT_DIR: dir },
    encoding: "utf8",
  });
  const log = (res.stdout || "") + (res.stderr || "");
  fs.writeFileSync(path.join(dir, "build.log"), log);
  const file = path.join(dir, "quizEmbedHtml.ts");
  if (res.status !== 0 || !fs.existsSync(file)) return { variant, ok: false, reason: `build failed (exit ${res.status}), see ${path.join(dir, "build.log")}`, log };
  const { html } = readBuild(variant);
  const meta = {
    variant,
    ok: true,
    ms: Date.now() - t0,
    bytes: html.length,
    sha1: crypto.createHash("sha1").update(html).digest("hex"),
    builtAt: new Date().toISOString(),
  };
  fs.writeFileSync(path.join(dir, "meta.json"), JSON.stringify(meta, null, 2));
  return meta;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const wanted = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(VARIANTS);
  const results = wanted.map(buildVariant);
  for (const r of results) console.log(r.ok ? `${r.variant}: ok ${(r.bytes / 1024).toFixed(0)} KB sha1 ${r.sha1.slice(0, 12)} (${r.ms} ms)` : `${r.variant}: NOT BUILT: ${r.reason}`);
  const ok = results.filter((r) => r.ok);
  if (ok.length === 2 && ok[0].sha1 === ok[1].sha1) console.log("warning: stock and engine bundles are identical (the alias did not apply)");
  if (results.some((r) => !r.ok && r.variant === "stock")) process.exit(1);
}
