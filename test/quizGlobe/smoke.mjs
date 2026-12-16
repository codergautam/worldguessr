// Mode coverage smoke test, per build: each mode loads, the globe renders
// (canvas not blank), a tap on the answer is accepted, and the page logs no
// errors. Covers solo Countries, Shapes, Capitals, States (US, IN, BR) and a
// Countries party race seen by the host and by a guest.
//
//   node test/quizGlobe/smoke.mjs [--variants stock,engine] [--only countries,party-host]
//
// Writes out/results/smoke/<variant>/<case>.png and summary.json. Exit code 1
// when any case fails.
import fs from "fs";
import path from "path";
import sharp from "sharp";
import { buildRaceOrder } from "../../shared/modes/party.js";
import { raceRounds, seededRng } from "../../shared/modes/rounds.js";
import { frames, openQuiz, pumpUntil, settle } from "./lib/page.mjs";
import { currentAnswer, interiorPoints, project, tap } from "./lib/quiz.mjs";
import { args, built, HERE, launch } from "./lib/run.mjs";

function partyGameData(now, host) {
  const order = buildRaceOrder(raceRounds({ mode: "countries", region: "all", micro: false }), 25, seededRng(7));
  const players = [
    { id: "me", username: "Maya", countryCode: null, host, score: 0 },
    { id: "other", username: "Sandra", countryCode: null, host: !host, score: 0 },
  ];
  const seats = players.map((p) => ({ id: p.id, username: p.username, count: 0, advancedAt: now - 1000, elapsedMs: null, left: false }));
  return {
    type: "game", gameId: "qg-room", code: "123456", runId: "run-1", mode: "countries", region: "all", islands: false,
    state: "guess", nextEvtTime: now + 600000, public: false, duel: false, configRevision: 1, myId: "me", host,
    rounds: 1, curRound: 1, timePerRound: 0, locations: [], players, roundHistory: [], raceCount: 25,
    race: { runId: "run-1", seq: 1, order, raceCount: 25, startAt: now - 1000, deadlineAt: now + 600000, hardDeadlineAt: now + 600000, seats, progress: { me: 0, other: 0 }, standings: null },
  };
}

const CASES = [
  { name: "countries", mode: "countries" },
  { name: "shapes", mode: "shapes" },
  { name: "capitals", mode: "capitals" },
  { name: "states-US", mode: "states", region: "US" },
  { name: "states-IN", mode: "states", region: "IN" },
  { name: "states-BR", mode: "states", region: "BR" },
  { name: "party-host", party: true, host: true },
  { name: "party-guest", party: true, host: false },
];

const IGNORED_CONSOLE = [/GPU stall due to ReadPixels/];

async function canvasStats(file) {
  const { data, info } = await sharp(file).raw().toBuffer({ resolveWithObject: true });
  const seen = new Set();
  let lit = 0;
  for (let i = 0; i < data.length; i += info.channels * 7) {
    seen.add((data[i] >> 3) << 10 | (data[i + 1] >> 3) << 5 | (data[i + 2] >> 3));
    if (data[i] + data[i + 1] + data[i + 2] > 60) lit++;
  }
  return { colours: seen.size, litSamples: lit };
}

async function runCase(browser, variant, c, dir) {
  const context = await browser.newContext({ viewport: { width: 800, height: 600 } });
  const page = await context.newPage();
  const result = { name: c.name, variant, ok: false, checks: {} };
  try {
    let state;
    let target;
    if (c.party) {
      state = await openQuiz(page, { variant, htmlMode: null, init: false });
      // INIT carries a gameData built on the page's own (virtual) clock.
      const now = await page.evaluate(() => Date.now());
      const gameData = partyGameData(now, c.host);
      target = gameData.race.order[0];
      await page.evaluate((gd) => window.__qg.reseed() || window.__embedApply({ type: "init", props: { party: { gameData: gd, seat: "me", timeOffset: 0, blocked: false }, lang: "en", volume: 0 } }), gameData);
    } else {
      state = await openQuiz(page, { variant, mode: c.mode, region: c.region });
    }
    await pumpUntil(page, () => !!window.__mfQuizMap, { timeoutMs: 60000 });
    await settle(page);
    const shot = path.join(dir, `${c.name}.png`);
    await page.screenshot({ path: shot });
    const cs = await canvasStats(shot);
    result.checks.renders = cs.colours > 30 && cs.litSamples > 500;
    result.canvas = cs;

    // A tap on the answer.
    let ll;
    if (c.party) {
      ll = interiorPoints()[target];
    } else {
      const ans = await currentAnswer(page);
      result.answer = ans && ans.round;
      if (!ans || !ans.round) throw new Error("could not read the current answer");
      target = ans.round.country;
      ll = c.mode === "capitals" ? [ans.round.long, ans.round.lat] : interiorPoints(c.mode === "states" ? `states/${c.region.toLowerCase()}.json` : "countries.json")[target];
    }
    if (!ll) throw new Error(`no point for ${target}`);
    let pt = await project(page, ll);
    if (!pt) {
      await page.evaluate((ll) => window.__mfQuizMap.jumpTo({ center: ll }), ll);
      await settle(page);
      pt = await project(page, ll);
    }
    if (!pt) throw new Error(`${target} not on screen`);
    const before = await page.evaluate(() => ({ chip: document.querySelector(".mf-quiz__chip")?.textContent, card: document.querySelector(".mf-card")?.textContent, msgs: window.__qgMessages.length }));
    await tap(page, pt);
    await frames(page, 120);
    const after = await page.evaluate(() => ({ chip: document.querySelector(".mf-quiz__chip")?.textContent, card: document.querySelector(".mf-card")?.textContent, msgs: window.__qgMessages.slice() }));
    if (c.party) {
      const intent = after.msgs.slice(before.msgs).find((m) => m && m.type === "quizPartyIntent");
      result.intent = intent && intent.pick;
      result.checks.pickAccepted = !!intent;
    } else {
      result.checks.pickAccepted = after.chip !== before.chip || after.card !== before.card;
    }
    result.tapped = { target, ll, pt };
    await page.screenshot({ path: path.join(dir, `${c.name}.after-pick.png`) });
    const errors = await page.evaluate(() => window.__qg.errors);
    const consoleErrors = (state ? state.console : []).filter((m) => (m.type === "error" || m.type === "pageerror") && !IGNORED_CONSOLE.some((r) => r.test(m.text)));
    result.errors = errors;
    result.consoleErrors = consoleErrors;
    result.blocked = state ? state.blocked : [];
    result.checks.noErrors = !errors.length && !consoleErrors.length;
    result.ok = Object.values(result.checks).every(Boolean);
  } catch (e) {
    result.error = String(e.stack || e);
  }
  await context.close();
  return result;
}

if (process.argv[1] && path.resolve(process.argv[1]).endsWith("smoke.mjs")) {
  const opts = args();
  const variants = opts.variants ? String(opts.variants).split(",") : ["stock", "engine"].filter(built);
  const only = opts.only ? String(opts.only).split(",") : null;
  const browser = await launch();
  const summary = { variants, results: [] };
  let failed = false;
  for (const variant of variants) {
    const dir = path.join(HERE, "out", "results", "smoke", variant);
    fs.mkdirSync(dir, { recursive: true });
    for (const c of CASES.filter((x) => !only || only.includes(x.name))) {
      const r = await runCase(browser, variant, c, dir);
      summary.results.push(r);
      if (!r.ok) failed = true;
      console.log(`${variant.padEnd(7)} ${c.name.padEnd(12)} ${r.ok ? "ok  " : "FAIL"} ${JSON.stringify(r.checks)}${r.error ? " " + r.error.split("\n")[0] : ""}${r.consoleErrors && r.consoleErrors.length ? " console: " + r.consoleErrors.map((m) => m.text.slice(0, 120)).join(" | ") : ""}${r.blocked && r.blocked.length ? " blocked: " + r.blocked.slice(0, 3).join(", ") : ""}`);
    }
  }
  await browser.close();
  fs.writeFileSync(path.join(HERE, "out", "results", "smoke", "summary.json"), JSON.stringify(summary, null, 2));
  process.exit(failed ? 1 : 0);
}
