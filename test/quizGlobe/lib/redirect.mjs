// Loaded with `node --import` before embed/build.mjs: every file the build
// writes into mobile/src/generated/ goes to $QG_OUT_DIR instead, so the
// harness builds the real quiz page without touching the committed output.
import fs from "fs";
import path from "path";
import { syncBuiltinESMExports } from "module";

const generated = path.resolve(process.cwd(), "mobile/src/generated") + path.sep;
const outDir = process.env.QG_OUT_DIR;
if (!outDir) throw new Error("QG_OUT_DIR is not set");

const redirect = (file) => {
  const abs = path.resolve(String(file)) + path.sep;
  return abs.startsWith(generated) ? path.join(outDir, abs.slice(generated.length, -path.sep.length)) : file;
};

const { writeFileSync, mkdirSync } = fs;
fs.writeFileSync = (file, ...rest) => writeFileSync(redirect(file), ...rest);
fs.mkdirSync = (dir, ...rest) => mkdirSync(redirect(dir), ...rest);
syncBuiltinESMExports();
