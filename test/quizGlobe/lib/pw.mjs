// Playwright is not a repo dependency: it is the preinstalled copy found
// through NODE_PATH (CommonJS resolution), so it is loaded with require.
import { createRequire } from "module";

const require = createRequire(import.meta.url);
const pw = require("playwright");
export const { chromium, webkit, devices } = pw;

// SwiftShader WebGL2 in headless Chromium.
export const CHROMIUM_ARGS = ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"];
