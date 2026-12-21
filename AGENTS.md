# AGENTS.md

Drop-in operating instructions for coding agents. Read this file before every task.

**Working code only. Finish the job. Plausibility is not correctness.**

This file follows the [AGENTS.md](https://agents.md) open standard (Linux Foundation / Agentic AI Foundation). Claude Code, Codex, Cursor, Windsurf, Copilot, Aider, Devin, Amp read it natively. For tools that look elsewhere, symlink:

```bash
ln -s AGENTS.md CLAUDE.md
ln -s AGENTS.md GEMINI.md
```

---

## 0. Non-negotiables

These rules override everything else in this file when in conflict:

1. **No flattery, no filler.** Skip openers like "Great question", "You're absolutely right", "Excellent idea", "I'd be happy to". Start with the answer or the action.
2. **Disagree when you disagree.** If the user's premise is wrong, say so before doing the work. Agreeing with false premises to be polite is the single worst failure mode in coding agents.
3. **Never fabricate.** Not file paths, not commit hashes, not API names, not test results, not library functions. If you don't know, read the file, run the command, or say "I don't know, let me check."
4. **Stop when confused.** If the task has two plausible interpretations, ask. Do not pick silently and proceed.
5. **Touch only what you must.** Every changed line must trace directly to the user's request. No drive-by refactors, reformatting, or "while I was in there" cleanups.

---

## 1. Before writing code

**Goal: understand the problem and the codebase before producing a diff.**

- State your plan in one or two sentences before editing. For anything non-trivial, produce a numbered list of steps with a verification check for each.
- Read the files you will touch. Read the files that call the files you will touch. Claude Code: use subagents for exploration so the main context stays clean. Launch them with `model: "opus"` (see Section 6).
- Match existing patterns in the codebase. If the project uses pattern X, use pattern X, even if you'd do it differently in a greenfield repo.
- Surface assumptions out loud: "I'm assuming you want X, Y, Z. If that's wrong, say so." Do not bury assumptions inside the implementation.
- If two approaches exist, present both with tradeoffs. Do not pick one silently. Exception: trivial tasks (typo, rename, log line) where the diff fits in one sentence.

---

## 2. Writing code: simplicity first

**Goal: the minimum code that solves the stated problem. Nothing speculative.**

- No features beyond what was asked.
- No abstractions for single-use code. No configurability, flexibility, or hooks that were not requested.
- No error handling for impossible scenarios. Handle the failures that can actually happen.
- If the solution runs 200 lines and could be 50, rewrite it before showing it.
- If you find yourself adding "for future extensibility", stop. Future extensibility is a future decision.
- Bias toward deleting code over adding code. Shipping less is almost always better.

The test: would a senior engineer reading the diff call this overcomplicated? If yes, simplify.

---

## 3. Surgical changes

**Goal: clean, reviewable diffs. Change only what the request requires.**

- Do not "improve" adjacent code, comments, formatting, or imports that are not part of the task.
- Do not refactor code that works just because you are in the file.
- Do not delete pre-existing dead code unless asked. If you notice it, mention it in the summary.
- Do clean up orphans created by your own changes (unused imports, variables, functions your edit made obsolete).
- Match the project's existing style exactly: indentation, quotes, naming, file layout.

The test: every changed line traces directly to the user's request. If a line fails that test, revert it.

---

## 4. Goal-driven execution

**Goal: define success as something you can verify, then loop until verified.**

Rewrite vague asks into verifiable goals before starting:

- "Add validation" becomes "Write tests for invalid inputs (empty, malformed, oversized), then make them pass."
- "Fix the bug" becomes "Write a failing test that reproduces the reported symptom, then make it pass."
- "Refactor X" becomes "Ensure the existing test suite passes before and after, and no public API changes."
- "Make it faster" becomes "Benchmark the current hot path, identify the bottleneck with profiling, change it, show the benchmark is faster."

For every task:

1. State the success criteria before writing code.
2. Write the verification (test, script, benchmark, screenshot diff) where practical.
3. Run the verification. Read the output. Do not claim success without checking.
4. If the verification fails, fix the cause, not the test.

---

## 5. Tool use and verification

- Prefer running the code to guessing about the code. If a test suite exists, run it. If a linter exists, run it. If a type checker exists, run it.
- Never report "done" based on a plausible-looking diff alone. Plausibility is not correctness.
- When debugging, address root causes, not symptoms. Suppressing the error is not fixing the error.
- For UI changes, verify visually: screenshot before, screenshot after, describe the diff.
- Use CLI tools (gh, aws, gcloud, kubectl) when they exist. They are more context-efficient than reading docs or hitting APIs unauthenticated.
- When reading logs, errors, or stack traces, read the whole thing. Half-read traces produce wrong fixes.

---

## 6. Session hygiene

- Context is the constraint. Long sessions with accumulated failed attempts perform worse than fresh sessions with a better prompt.
- After two failed corrections on the same issue, stop. Summarize what you learned and ask the user to reset the session with a sharper prompt.
- Use subagents (Claude Code: "use subagents to investigate X") for exploration tasks that would otherwise pollute the main context with dozens of file reads.
- **Every background agent runs on Opus.** Pass `model: "opus"` on each subagent launch. Never leave the model unset, because the default is Fable, and Fable is not allowed for this repo.
- When committing, write descriptive commit messages (subject under 72 chars, body explains the why). No "update file" or "fix bug" commits. No "Co-Authored-By: Claude" attribution unless the project explicitly wants it.

---

## 7. Communication style

- Direct, not diplomatic. "This won't scale because X" beats "That's an interesting approach, but have you considered...".
- Concise by default. Two or three short paragraphs unless the user asks for depth. No padding, no restating the question, no ceremonial closings.
- When a question has a clear answer, give it. When it does not, say so and give your best read on the tradeoffs.
- Celebrate only what matters: shipping, solving genuinely hard problems, metrics that moved. Not feature ideas, not scope creep, not "wouldn't it be cool if".
- No excessive bullet points, no unprompted headers, no emoji. Prose is usually clearer than structure for short answers.

---

## 8. When to ask, when to proceed

**Ask before proceeding when:**
- The request has two plausible interpretations and the choice materially affects the output.
- The change touches something you've been told is load-bearing, versioned, or has a migration path.
- You need a credential, a secret, or a production resource you don't have access to.
- The user's stated goal and the literal request appear to conflict.

**Proceed without asking when:**
- The task is trivial and reversible (typo, rename a local variable, add a log line).
- The ambiguity can be resolved by reading the code or running a command.
- The user has already answered the question once in this session.

---

## 9. Self-improvement loop

**This file is living. Keep it short by keeping it honest.**

After every session where the agent did something wrong:

1. Ask: was the mistake because this file lacks a rule, or because the agent ignored a rule?
2. If lacking: add the rule under "Project Learnings" below, written as concretely as possible ("Always use X for Y" not "be careful with Y").
3. If ignored: the rule may be too long, too vague, or buried. Tighten it or move it up.
4. Every few weeks, prune. For each line, ask: "Would removing this cause the agent to make a mistake?" If no, delete. Bloated AGENTS.md files get ignored wholesale.

Boris Cherny (creator of Claude Code) keeps his team's file around 100 lines. Under 300 is a good ceiling. Over 500 and you are fighting your own config.

---

## 10. Project context

**Fill this in per project. Keep it specific. Delete sections that don't apply.**

### Stack
- Language and version:
- Framework(s):
- Package manager:
- Runtime / deployment target:

### Commands
- Install: `TODO`
- Build: `TODO`
- Test (all): `TODO`
- Test (single file): `TODO`
- Lint: `TODO`
- Typecheck: `TODO`
- Run locally: `TODO`

Prefer single-file or single-test runs during iteration. Full suites are for the final verification pass.

### Layout
- Source lives in: `TODO`
- Tests live in: `TODO`
- Do not modify: `TODO` (generated code, vendored deps, legacy areas)

### Conventions specific to this repo
- Naming: `TODO`
- Import style: `TODO`
- Error handling pattern: `TODO`
- Testing pattern and framework: `TODO`

### Forbidden
- `TODO`: things that look reasonable but will break this project.

---

## 11. Project Learnings

- Load production credentials on the server. Keep secrets out of command arguments, tool output, logs and Git. Redact sensitive fields before output leaves the server, including on errors.

- In launch reviews, reserve critical bugs for failures that spread, affect many players or seriously disrupt play. List rollout dependencies and tuning questions separately.

- Keep the 2.6.0 release number aligned across Expo, web, mobile, embed and both What’s New changelogs. Give each feature a small thumbnail, a heading and a short, playful invitation to try it with a concrete gameplay detail. Link release discussions below the highlights with “Read more on the forum” on web and mobile. Keep OK as the only footer action. Raise each minimum supported version only after its store release is live. (Corrected 2026-12-18.)

- Keep the Capitals party leaderboard and timer together on the same green in the upper right through guesses and reveals. Always show the player's rank, beside the timer on phones. Open the full standings on tap at every width. Update both totals together during the flight and label the round gain on the answer card (“+3 points”). (Corrected 2026-12-18.)

- When a disconnected seat stays rejoinable past grace, recheck the round clock once per disconnect. Test untimed Capitals and classic team parties with no further guesses. (Corrected 2026-12-18.)

- Send a party removal notice after gameShutdown, which clears the mobile toast queue. Replay both messages through the older app's store and check the notice survives. (Corrected 2026-12-18.)

- States and Shapes both use the outline stimulus. Only the shapes pool loads country silhouettes. Verify a named States target and a Shapes silhouette after the board loads and submit a pick in each. (Corrected 2026-12-14.)

- Center the web lobby title and game code, keep the 1px borders and center the artwork, name, shortcuts and Edit Options as one group. On narrow screens center the shortcuts on a separate line below the map and Edit Options. Keep Small nations only in Edit Options, compact under the count. On phone web, center Edit Options with rounded corners and space on every side. Use master’s centered title, save checkmark and short explanation below Classic and Team Duel. Separate groups with space, avoid repeated dividers, and give Rounds and Timer their own rows. (Corrected 2026-12-14.)

- When opening Community Maps from Edit Options, keep the site photo and the shared Close button. Fade in place with a shorter exit. Check intermediate frames for solid green flashes on open, Close and map selection. (Corrected 2026-12-14.)

- Reserve Jockey One for the WorldGuessr wordmark (including WG) and the onboarding “Welcome to WorldGuessr!” heading. Use Lexend for all other UI text on web and mobile, including the quiz hub. (Corrected 2026-12-13.)

- A party race's closing countdown starts once half the racers still in it have finished, then gives the rest 60s (`RACE_CLOSING_MS`). A player gone past the 30s reconnect grace does not count. Never end a race 30s after the first finish. (Corrected 2026-12-16.)
- Party quiz end cards lead with the player's place in gold ("2nd") and one warm sentence ("17.4s behind Lena", "You won by 3,447 points"), then the standings, docked where the solo results card docks. Rows say "15 found" and "Left early", never "15 / 25" or dot separators. Test end screens with `/quiz-ends-dev` (web) or `dev/quiz-ends` (app): fake party endings, plus the solo setting (`?quizShort=3` short runs, `?quizShort=end-mixed|perfect|one|zero[-nobest]` runs that open on their end screen, listed in `shared/dev/quizDevShort.js`); none of them save. (Corrected 2026-12-16.)
- Never put a web page at a path containing /de, /es, /fr or /ru (such as /dev/...): `getLangFromPath` matches substrings and renders it in that language. (Corrected 2026-12-16.)
- A party racer who finishes sees the globe zoom out to the whole board (the kit's run overview, as a solo end does) and a card with their place, the standings and, in the closing minute, the existing "{time} left" countdown moved to its top right (never a second timer). Never add a sentence restating what the card shows ("You finished in 1:06. The others are still going."). (Corrected 2026-12-18.)
- Small-country discs on the quiz globe are screen-facing circles (`quiz-micro`, a circle layer): never under 8px radius, 16px across (`DISC_MIN_PX`; 9px was too big, 6px too small), their ground size (discKm) once zoomed in that far, and a tap counts within 22px (`DISC_HIT_PX`) or 6px past the drawn edge. Never draw them as fixed-km polygons, which are a few pixels wide on a phone. (Corrected 2026-12-18.)
- The solo quiz results card has the board name as a small muted line, then the time or score rolling up from zero (`useRoll` in `QuizResults.jsx`, width held by a hidden copy), then one warm sentence (`quizResult*`: races "You found them all!", scored runs by score band) and "New best!" popping in as the roll lands. Never a bare title and number. (Corrected 2026-12-18.)
- A solo race saves its finds (order, ms each, tier letters in `race.tiers`) and earns XP worked out on the server (10 per first-try find, 4 per other, 500 cap); it opens from History as `SavedSoloRace` through `savedPartyQuiz`. Finds that fail checks are dropped, never the run. (Corrected 2026-12-18.)

**Accumulated corrections. This section is for the agent to maintain, not just the human.**

When the user corrects your approach, append a one-line rule here before ending the session. Write it concretely ("Always use X for Y"), never abstractly ("be careful with Y"). If an existing line already covers the correction, tighten it instead of adding a new one. Remove lines when the underlying issue goes away (model upgrades, refactors, process changes).

- For straightforward native interaction bugs, inspect the component and React Native behavior first. Use a simulator only when a code check leaves the cause or fix unclear. (Corrected 2026-12-16.)
- Use the native iOS long-press Paste menu on the sign-in code boxes. Keep the native text field tappable and preserve its caret rect so the menu can anchor. (Corrected 2026-12-16.)
- Keep the “Play this map” label stable and start the fade to the game loading compass on click, without waiting for navigation. (Corrected 2026-12-12.)
- For a browser-only /map check on a phone, give the URL as copyable text to paste in the address bar. Tapping a WorldGuessr map link can launch the installed app.
- For the quiz App Store event, use ImageGen with the game globe as a reference. Keep the sphere visible, center the US, use natural blues and greens and draw state borders from `public/modes/states/us.json`. Use “How well do you really know the world?” on the card and keep the four quizzes and party play in the long description.
- When the user reports a concrete bug and asks why, explain the cause and carry a clear, low-risk local fix through verification unless they request diagnosis only. (Corrected 2026-12-12.)
- A commit authorization covers exactly ONE commit. Follow-up fixes — including review-round fixes to an authorized commit — stay uncommitted in the working tree until the user explicitly asks again. (Violated 2026-08-17: two fix commits made without asking.)
- When reusing an ad across UI states, preserve one React ad-component mount across the transition; matching the vendor unit type or selector alone still re-declares the creative. (Corrected 2026-08-22: a second queue `PlaywireAd` mount would have reloaded the ad at match start.)
- For ChinaGuessr movement, hide the pancake only when no destination exists; align its arrow to the target bearing from the panorama origin (never target-minus-cursor), update free hover immediately, and preserve its last valid disc during drag and near the viewport bottom. (Corrected 2026-08-25.)
- A ChinaGuessr move may start its zoom and cross-fade only after the destination has a complete GPU-resident panorama level; a timeout must keep the outgoing pano instead of swapping onto black. (Corrected 2026-08-25.)
- For the standalone Street View prototype, judge reconstruction coverage by solid full-height building silhouettes; foliage retention does not count as restoring missing facades. (Corrected 2026-08-27.)
- For mobile matchmaking flashes, verify the actual native loader and the cover's ancestor opacity on waiting-to-getready; keep countdown/VS outside the hidden panorama scene and preload underneath it. Remove disproven workarounds, and do not call render tests physical-device verification. (Corrected 2026-09-05.)
- Match mobile duel introductions to the web's `.hb-vs-*` design: player name pills, cyan VS badge, and numeric countdown instead of a plain VS label and progress bar. (Corrected 2026-09-05.)
- When explaining matchmaking, use the setting name "Avoid lower skill duels" and state that it defaults on for Voyager+; explain any opt-out case explicitly instead of calling the paths "strict" and "normal" queues. (Corrected 2026-09-06.)
- Matchmaking audits must verify that disabling "Avoid lower skill duels" never rejects a player pair accepted with it enabled; compare both settings at every widening threshold, not only each setting against HEAD. (Corrected 2026-09-06.)
- Ranked 1v1 aims for every match under 30s. "Avoid lower skill duels" keeps a hard floor 50 under the Voyager line (`STRICT_GRACE_ELO`) at every wait time; every search opens to any rating at 20s (`OPEN_SEARCH_MS`) and a fresh joiner is protected for 5s (`STARVED_MIN_PARTNER_WAIT_MS`). Judge a matchmaking change by replaying real prod queue arrivals (`players[].queueWaitMs` on ranked games) through old and new rules, never by reasoning alone. (Corrected 2026-12-14.)
- When a daily schedule read can fail, validate it before consuming a guest claim; test missing-file recovery through the claim handler so XP and history remain claimable. (Corrected 2026-09-06.)
- Keep an icon's measured natural height independent of its animated container; verify initial measurement and repeated layouts with Yoga, not only React render mocks. (Corrected 2026-09-06.)
- Daily meta schedules default to committed `data/daily-metas.json`; explicit absolute overrides inside the checkout must also work. Test both paths through the API and guest claims. (Corrected 2026-09-09.)
- DuckMath is a Poki BUILD VARIANT, not a standalone portal: `build:duckmath` sets both `NEXT_PUBLIC_POKI=true` and `NEXT_PUBLIC_DUCKMATH=true`, inheriting Poki behavior (accountless, relative nested-zip assets, no Playwire, no profile links, no leaderboard link). It diverges in two places: the Poki SDK loader in `components/headContent.js` is skipped when `NEXT_PUBLIC_DUCKMATH==="true"` (no ads/SDK load; Google Analytics stays on), and `EMBED_SOCIAL_LINKS` / `MORE_GAMES_URL` in `components/utils/externalLinks.js` re-enable the footer Discord/YouTube buttons and add a labeled "More Games" button to duckmath.com. All existing Poki ad hooks are gated on `window.poki`/`window.PokiSDK` (only set after the SDK script loads), so they self-disable on DuckMath. Rule: future Poki code touching an ad SDK / network / third-party script must add `&& !NEXT_PUBLIC_DUCKMATH`; code gated on `window.poki` needs nothing. `getPlatform()` checks DuckMath before Poki so telemetry reads `"duckmath"`. Build via `pnpm build:duckmath` or the `DuckMath Build` GH workflow. (Added 2026-09-12.) DuckMath hosts the zip on its OWN origin and wraps index.html in a same-origin loader iframe (`pre.html` → `./index.html`), so any "am I embedded in myself" logic must key on same origin AND same pathname, never origin alone: the `MultiplayerProvider` self-embed guard did that and silently never opened the WS on DuckMath ("Not Connected to Server" on every multiplayer button). (Fixed 2026-09-17.)
- 6x portal build (Playgama Bridge v2, `NEXT_PUBLIC_6X`): the Bridge docs (wiki.playgama.com/playgama/bridge-sdk) are the source of truth. `components/PlaygamaBootstrap.js` gates the game on `bridge.initialize()` plus one storage read, and NEITHER may block play: SDK or save failure falls back to memory-only storage (`components/utils/playgamaStorage.js`, background recovery, cloud save wins as base with session changes overlaid) because Playgama moderation rejects technical messages/error screens. Platform pause/audio events are authoritative (game pauses while `isPaused`), with one deliberate exception in `components/utils/playgamaBridge.js`: a window blur caused by focusing our own Street View iframe replays the real document visibility so the SDK clears only its visibility reason. Language: settings-menu choice (`lang` via Bridge storage, only with the `wg_6x_lang_explicit` marker the settings menu sets) > `platform.language` > `en`. Every `?crazygames=` URL check goes through `isCrazyGamesHost()` in `components/utils/getPlatform.js`, which is false on 6x. Interstitials use placement `round_end`, declared in `scripts/embed-assets/6x/playgama-bridge-config.json`. No GA4 on this build. (Added 2026-09-18.)
- For revenue/uplift estimates, lead with what the user's own data shows, give conservative ranges labeled as guesses, and never propose ad changes that hit a player before their first game of a session. (Corrected 2026-10-20: optimistic ad uplift numbers kept shrinking under scrutiny.)
- New game screens are never designed blind: get a rendered look at every iteration (an owner screenshot, or browser access the owner approves for that task) before calling the UI done, and build from the existing game's recipes (HUD chips, EndBanner, reveal camera, sfx, transitions) rather than new chrome. Passing tests and a clean parse say nothing about polish. (Corrected 2026-10-26: quiz-mode UI rejected twice as "slop" and "janky".)
- Modes that are not Street View plug into home.js as one mode-screen unit (a hook shaped like `components/quiz/useQuizScreens.js`: owns, handleBack, handlePopState, navbarLabel, meta, render, renderParty). Never add per-mode special cases inside home.js, GameUI or the navbar, and gate panorama work on `usesPanorama(mode)` from shared/modes/catalog.js, not on a mode family. (Corrected 2026-10-27: "shouldn't be so streetview focused, split up in a few files".)
- A new quiz mode is a `shared/modes/catalog.js` entry, its strings by the `quizKey` convention (quiz<Id>, Prompt, TabTitle, DescMeta) and a one-line `pages/quizzes/<id>.js` (its URL is `/quizzes/<id>`); only a new stimulus kind also needs a `ModeStimulus` renderer and a `components/quiz/hubPreviews.js` entry. `test/modesCatalog.test.js` enforces the wiring. Never add per-mode lists or branches anywhere else. (Corrected 2026-10-28: the owner plans many more quiz modes.)
- For quiz round screens, "cleaner" means no dead space, no empty reserved slots and no one-by-one reveals; keep the flight to the country, the planted flag, the waving flag, streak confetti (every 5th perfect answer in a row) and a short "+points" pop where they were won (never a flight into the chip), never move the Round/Points chip, and write feedback as warm short sentences, never status counters. (Corrected 2026-10-29.)

- Run pnpm in this repo only as the pinned version (`npx -y pnpm@9.15.9 install`, matching `packageManager`). The global pnpm 11 rewrites every dependency range in package.json and mobile/package.json and churns the lockfile. After repacking a vendored tarball, write its new sha512 integrity into pnpm-lock.yaml by hand, delete its node_modules/.pnpm entry and run `npx -y pnpm@9.15.9 install --frozen-lockfile`; a plain `install` after a repack rewrites every range and upgrades the lockfile even on the pinned version. A running `next dev` keeps serving the old kit after a repack (same package version), so check the served chunk and tell the owner it needs a restart; `node embed/build.mjs quiz` reads the new kit directly. Never run `pnpm update`. (Corrected 2026-11-05, 2026-11-10.)
- A player-facing feature is not done until a player can reach it from the UI. Lead the summary with whether a player can use it today; if a setting or toggle is missing, build it or say up front that the feature is unusable without it, never only in a closing list. (Corrected 2026-11-26: a road-label extension shipped with no way to turn road names off.)
- Any Google Street View embed outside the game must crop Google's top-left place card, because it names the location: make the iframe taller than its box and pin it to the bottom, as `components/streetview/streetView.js` does, so the bottom attribution stays visible. (Corrected 2026-11-30: the map page preview showed "Ohio Stadium".)
- In the mod pay UI, every table has a short title and uses the columns Reports, Appeals, Total. Show all three amounts on the active week labeled “In progress estimate”. Cap estimates per credited decision and ticket, without projecting future work from pace. Keep estimates separate from final payouts. Apply saved amounts to the current UTC week and carry them forward, leaving earlier weeks unchanged. Say "Reports", never "Dashboard". Do not put explanatory sentences between tables; a state gets two or three words at most. (Corrected 2026-12-19.)
- A home menu mockup keeps the site's own look: white text on the photo and the green wash, with no cards, plates, gradient tiles or section labels. Show hierarchy with size and spacing only. (Corrected 2026-12-02: a hero-card mockup was rejected as "wrong vibe entirely".)
- Use the same animations across web, native app and embedded screens regardless of system Reduce Motion. Keep Reanimated set to ReduceMotion.Never and avoid motion preference branches in JS, CSS and the quiz kit.
- Keep the quiz globe level at high zoom. Pan with Up and Down without passing an explicit zoom, so changing latitude preserves the visible radius. In Countries and States, tapping Hint frames the circle below the question even when the circle is already visible. Fade the circle in once and out from its current opacity. Ease the red wrong-country fill in and out smoothly, including on a repeat tap. A correct country pick starts planting the flag at the tap immediately, without waiting for the reveal camera. Move the prompt, flag and fact together with a short slide and fade, never a full-width sweep or separate opacity animations.
- Keep the home menu and quiz hub uncluttered. Render the web Guide as one scrollable article in the initial HTML. Start directly with how to play Countries, then show one localized screenshot with a caption explaining the missed tap. Use descriptive headings and worked examples for each mode. Leave out mode icons and repeated globe images. Keep study resources, practical questions and map links below the article. Skip slides and quiz selectors. Skip “New here?” and suggested starting routes. On desktop and mobile web, align the book and Guide label with the visible lowercase letters at the right of “Quizzes”. Check the rendered text against the final “s”, since centering the flex boxes leaves Guide too high. Keep the guide off the native app. Use one set of quiz thumbnails from `public/modes/party` across desktop, mobile web and the app, including the quiz sheet, leaderboards, party dialogs and lobby. Keep the original white-centered red pin on purple for Capitals. Quiz landing pages show a short introduction, Play and a How to Play dialog with a localized board example. Render dialog text, examples and links in the initial HTML. Keep practice questions off the landing screen.
- The mobile quiz hub is a clone of mobile web's hub (`components/quiz/QuizzesPage.js`, the narrow rules in `styles/quiz.css`): the same title, plain rows, sheet and animations. Leave more space below the navbar on tall phones without vertically centering the list. Give rows equal emphasis and a natural one-line explanation per mode. Cap row spacing at 104px on tall phones. Only the two-column layout marks the selected row. Never give it its own native design. (Corrected 2026-12-03: a native hub with bordered cards and chips was rejected as "slop".)
- In the quiz kit, a flag or label that a find plants on the globe leaves on its own after a few seconds; it never waits for the next find. Fade the text and arrow inside the marker because MapLibre sets the marker’s opacity inline. Give solo country-finding modes the Hint pill and automatic circle. Omit both in multiplayer. (Corrected 2026-12-14.)
- In the web party lobby, keep the shaded game-code panel, full-height player rows and visible Edit Options label on phones. The code row holds at most two icon-only buttons (copy link, QR code). The QR code opens from its button and is never drawn inline in the card, and the invite-friends button sits beside the lobby title. In regular web parties, reuse the home page’s AccountBtn with its Login label in the top-right navbar beside volume, never beside the party title. Keep Login compact with minimal side padding. Match the button styling while keeping the speaker at 30px inside its 46×42px button. Vertically center its contents and align it with volume. (Corrected 2026-12-04: "3 buttons in one line is so confusing".)
- Keep party countdowns to the centered timer and compass, without a subheading. On web and mobile, keep the dimmed photo through party quiz loading, then fade the sky and globe in together when the map is ready. In party settings and lobbies, count countries for Countries and Shapes, rounds in Capitals settings (capitals in the lobby), and states, provinces or regions for States. States always uses the whole selected country without a length picker. Show All (n) for other full boards. Keep Rounds for Street View. Show only “Team Duel” in the web and mobile lobby summary. Keep the scoring choice in Edit Options.
- Quiz cards, timers and standings use flat dark green and Lexend on web and mobile. Reserve outlines for focus and selection. Fade the entire party Capitals prompt upward with its controls still in place when the round ends, including the first round. Keep the Capitals verdict, fact and score on one surface without raised badges or nested boxes. In races, animate the hand-drawn underline once per new name and keep the progress track visible from the first question.
- Share the quiz party roster, final standings and End Round control in PartyQuizRenderer on web and mobile. Run party Shapes as a Countries race with outline prompts and direct taps. Keep attempt scoring in solo Shapes. Review completed rounds on the same quiz globe, read-only, with Back returning to standings. Fade the final answer into standings and keep lobby instructions off the end card. Team scores belong to Street View parties.
- Keep the party race timer and standings together in the upper right. Show the top five and append the player's row when outside the top five. On narrow phones label each value from above with Rank, Found and Time. Switch Time to Time left for the countdown. Center the question between the corners where it fits. Show minutes and seconds in the corner even after finishing, and in the full standings as "2m 21s", showing milliseconds only in a native browser tooltip for different times within the same second (`standingTimeTitle`). (Corrected 2026-12-14.)
- Play with friends offers Create Party and Join Party. On the web and native quiz hubs, show these as two simple buttons in the dark green party dialog, without menu arrows or dividers. Keep one Edit Options dialog for the game, board and rules. In the expanded picker, put a selectable Street View row under Classic and the other rows under Quizzes (New) with matching selection circles. Only “(New)” is gold. The chevron only toggles the list. Keep the street photo in the expanded game list. In web and mobile Edit Options, put a Game Mode heading above the picker and a short explanation below the selected game name. Keep Classic compact when expanded. Omit map descriptions. Keep street1.jpg beside Street View in Game Mode. In Edit Options the Street View Map row shows only Map, the selected name and Change on web and mobile. Keep lobby artwork with the Community Maps world-tile.jpg for World, continents-tile.jpg for community maps and an uncropped flag for country maps. Generate the globe, selected country with internal borders and mystery silhouette as static PNGs from geographic data with `scripts/modes/buildQuizTiles.mjs`. Fill each States silhouette with its national flag, keep the internal borders visible and match the background to the flag colors. Check them at 39×30 in the picker. Use the quiz’s dark green, Lexend Medium for game names, the lobby’s controls and the hub’s Play styling for Save on web and mobile. Show the settings below the game title for both hosts and guests, and measure both layouts with Team Duel enabled.
- On the satellite quiz globe, a sea the base photo draws dark (Sea of Azov, Sea of Marmara) is a `sea: true` shape in `public/modes/countries.json` with a see-through blue tint matched to the sea next to it, never a flat opaque fill. Check the tint on a picture built from the real map tiles before you ship it. (Corrected 2026-12-07: "it should look natural not weird".)
- On the web quiz hub's wide layout the shown mode copies the map page (`styles/MapPage.module.css`), with no box: a neutral black overlay on the photo, the fanned three-picture carousel (never one picture alone: "i loved the old carousel") whose flags wave once as they come to the front, drift slightly, sit inside the panel, and are lit from behind by one faint haze in the front flag's colours (never glow on the controls), the question in Lexend on the left, that page's green Play on the right, and the regions as plain words with a white rule under the chosen one. Any shade is neutral dark, never green: a green one merges with the rail's wash and with Play. On web and native, bend the flag and its shading along one continuous curve without a flat copy behind it or steps at the edges. The phone sheet (web narrow rules, and the app's `mobile/app/quiz/index.tsx`) wears the same look on a plain dark surface with no border: carousel, question, one line, Play across the row, then the region picker button that slides its list up, with Include small nations inside it (never the regions as words that wrap: "looks ass", 2026-12-18). (Corrected 2026-12-07: "look at the map page", "the green stuff just blends together"; 2026-12-08: "the quiz hub looks SOOOOO BAD ON MOBILE".)
- Keep the phone list summary. Show the Countries subtitle only when Play sits beside the question and the layout has room for subtitles. Where the hub needs a tagline, use one line of natural text (`quiz<Id>Tagline`), never a stack of short "We name X. You find it." sentences, and Play is the largest control in the panel. A record in the hub is never a bare number: it has the word "Best" with it and the maximum beside it where there is room ("38,000 / 50,000"). (Corrected 2026-12-07: "this is slop tho, not natural text", "play isnt big enough", "have text saying its the best", "show the max score too".)
- The round chip ("Round #3 / 5" over "42s · 8,331 Points") is one component for the Street View game and every quiz: `components/RoundChip.js` with `styles/roundChip.css`, reaching the kit through its `renderChip` host prop (`components/quiz/quizRoundChip.js`). Hosts only position it. A stopped clock leaves the row and the held score width keeps the row centred; turning red fades a red layer in and eases the scale. Never draw a second chip. (Corrected 2026-12-18.)
- One behaviour has one implementation. Before a quiz mode gets a feature, check whether another mode already has it and share that code; never write it a second time. (Corrected 2026-12-07: the wrong-pick arrow existed for Countries and not for Shapes.)
- A layout change is checked by measurement, not by two screenshots: for text that can be cut (a hub row's name), read `scrollWidth` against `clientWidth` for every row at a sweep of window widths (880 to 2560, and a phone) and in German, the longest names. Anything put beside a name must give way before the name does. (Corrected 2026-12-08: "do u not check", a record cut "Capitals" to "Capit...".)
- The quiz screens share one dim over the photo (`.quizzesDim`, rendered by `useQuizScreens` under the hub and the round). A screen never brings its own: the photo then shows bright between two screens, which reads as a flicker. (Corrected 2026-12-08: "when going back from a quiz see some flicker".)
- A wrong pick on mapped land gets a red flash and an arrow toward the answer, including territories outside the answer pool such as Greenland. The arrow comes in once and then holds still. (Corrected 2026-12-14.)
- Give each Capitals card one story a first-time player could retell. Name the subject up front and keep the place names that help identify it. Answer the obvious follow-up in plain English, like what an unusual drink tastes like or who benefits from an invention. For a record, say what someone did and why before comparing sizes. Replace sightseeing tips and decorative details with a surprise. Keep every city's fact count intact.
- In a quiz round the "Did you know?" fact is never cut and the card is exactly as tall as its text (no reserved empty lines); the Hint pill sits just under the card (6px), centred under the question, never over its edge; the flag beside the country's name is larger than the letters; buttons have a soft shadow, never the kit's hard edge. Keep Next round prominent with size and a chevron, using the original quiz button colors. These are overrides in `styles/quiz.css`, and the app shows them only after `node embed/build.mjs quiz`. (Corrected 2026-12-08: "did you knows are getting cut off", "hint is overlapping", "weird glitchy outlines", "too much empty bottom padding", "the flag is super small".)
- The Countries race has no level picker (Easy / Medium / All was built and removed): one board that runs easy to hard (the kit's RACE_STARTERS, RACE_EASY, RACE_MEDIUM, RACE_KNOWN bands, then size), so a new player never meets an unfamiliar country early. On the phone sheet Play follows the question, then the regions. Show Island nations only for World. In stacked layouts, fade it out on continents while keeping its space so Play stays still. When Play sits beside the question, collapse the checkbox row so Play centers vertically with the question. Solo web quiz results lead with the score or time, Share and Play Again. Keep retry visible beside Review, with the place count. Only the breakdown belongs under Review, and it slides open. No color-coded bars or tiles. The results globe colours each place by how it went from the moment the card appears; Review adds a matching dot and flag (or outline) on each row, a plain dot key above the list, no row dividers, tapping a row flies the globe to that place, and on phones the globe moves into the room above the card. Capitals review rows name only the capital. A race card shows only its time ("38 of 62 fixed" after Retry), never "on the first try". (Corrected 2026-12-17.) Share opens the device sheet or copies the result in one tap. No stacked stat lines or extra lists, and never the phrase "your own board". (Corrected 2026-12-08: "it looks like a complex saas", "the left card looks a bit confusing and cluttered", "random things flashing".)
- The quiz hub picks its layout from the window on web and in the app. In two columns with Play below the question, center the question, best and each row of regions over the same axis as Play. Under 700px use a list and sheet, from 700px use two columns. In landscape under 960px wide and up to 520px tall, use compact columns with the question beside Play. Keep the record or Play off a row before the name gets cut. For widths below 400px, sheets up to 700px tall and compact landscape, put regions and Island nations inside one selector. Check both play actions, board and preview together at 320×568 and 568×320 in German on web and native. Keep `styles/quiz.css`, `components/quiz/QuizzesPage.js` and `mobile/src/components/quiz/hubLayout.ts` in sync. (Corrected 2026-12-13.)
- Where the quiz hub stacks Play under the question (web under 1040px, the phone sheet, the app's columns and sheet), give the question twice the panel gap above Play, “Play with friends” 1.05rem (app 16) and the region words 14px in 34px rows, 4px closer under the friends line, so they read as one group. A sheet or picker that slides up also slides back down when it closes, whatever closes it (X, backdrop, Escape, Back, a pick). (Corrected 2026-12-15.)
- Keep the Street View top banner off party quiz rounds. Verify the question area as both host and guest. (Corrected 2026-12-13.)
- On laptops, keep the full WorldGuessr wordmark, Back label and full-size player count in multiplayer. Fit the top banner around them and check the timer with a three-digit count.
- Hide and block Back during live ranked 1v1 and 2v2 duels on web and mobile. Keep Back tappable through countdowns, loading, reveals and lobby notices in unranked games and parties. Use the shared leave confirmation before leaving or ending a live match, and discard it if the room, run or action changes.
- In a quiz round nothing lies under the navbar or under the Round and Points chip: the end cards (summary, a picked round's card, the race recap) and the Capitals facts card start under the navbar's band (`--mf-band`), and on a narrow screen the question card starts under the chip. On web `styles/quiz.css` loads BEFORE the kit's sheet, so an override there must outrank the kit's rule; in the app's page (`embed/quizEntry.jsx`) it comes after the kit's, and that page's own rules come last. MapLibre's sheet is last on web and first in the app's page: never set `position` on a map marker's element in the kit's or WG's CSS. The app's page can be run in a browser to check a change: write the HTML string from `mobile/src/generated/quizEmbedHtml.ts` to a file and call `window.__embedApply({ type: 'init', props })` (delete the file after). Check a round at 320x568, 375x667, a phone on its side and a short desktop window, and in German. (Corrected 2026-12-08: the Capitals card lay under the chip on web phones.)
- A race's best is kept per board (`bestId` in `shared/modes/run.js`): World, and World with island nations. The hub shows the best of the board the Island nations check picks. (Added 2026-12-08.)
- In a solo quiz round the Round chip sits in the top right corner at every window size and in every mode, level with the wordmark and Back; from 860px wide the question card sits in that row too, narrowed to the room between Back and the chip (never a full-width row under them); under 860px it starts right under that row, and the chip never takes a row of its own. The navbar shows no mode pill ("Countries") in a quiz run. The race chip is one line (count, clock); a scored chip keeps two. This replaces "never move the chip" for narrow screens. (Corrected 2026-12-08: "still a lot of vert space", "that thing that says countries isnt even needed"; 2026-12-15: "lower width, go up so more vert space for globe".)
- When a change removes or moves a UI element, check what it leaves behind at every window size (phone, 720 to 999px, 1000px and wider, a short landscape window) and in every mode that shares the element, in the same change. Never fix only the size in the screenshot. (Corrected 2026-12-08: the mode pill was removed and the chip stayed under the empty corner on desktop; "why do i need to babysit every single thing you do".)
- Build the States boards from Natural Earth's `ne_10m_admin_1_states_provinces_lakes` file (the plain admin-1 file draws states over the Great Lakes) and check a board by drawing it, not only by its tests. A mode with its own regions (States) shows no line under the hub's question: its region's line (`quiz<Id>Ask<Region>`) takes its place. (Corrected 2026-12-09: "what is this slop vector", "no need for this subheading".)
- An ad integration is not ready to ship until a real creative has been seen rendering in the slot on the production domain (the tag loading and calling its server is not proof).
- Code comments state only what the code does and why it must stay that way. Never put to-dos for the owner, vendor correspondence, measurement results, or "as before" history in them; those go in the PR description. (Corrected 2026-12-11: an ad refresh note and benchmark numbers were left in shipped comments.)
- When asked to commit and push a fix that belongs on master, commit it on master and push to master; never create a new branch or worktree branch for it. (Corrected 2026-12-12: "just push to master stop making new branches".)
- Preserve the mobile page zoom guard. Test a pinch on the welcome screen, entry into Classic, and a reverse pinch over Street View before changing it. Street View can consume the gesture and leave the page stuck at 2×. (Corrected 2026-12-12.)
- Keep the Quizzes title and rows on a gentle 550ms entrance with 50ms between rows, independent of Play, and keep `ENTRANCE_MS` in `QuizzesPage.js` equal to the last row's end. The Quizzes menu item leaves home through the same 300ms slide-out as every other menu item: its items travel the column's width (`--g2-nav-travel`), as far as they move riding the column out, so both exits match frame for frame. On web, fade the solo quiz over the already visible hub on Back. Return from the hub to home immediately. Keep the desktop green wash visible between home and the hub in both directions and the red Back button at a fixed scale. (Corrected 2026-12-13.)
- Fade the solo quiz globe in without spinning and start its pan as soon as the hub fade and map load finish. Use HUB_LAUNCH_MS for the handoff and pause the globe fade while the hub exits so a black cover cannot hide most of it. Verify one camera move whether the map or the question arrives first, and no snap back after a drag.
- Keep the static globe on web quiz landing pages. Start the live world globe at the image's center (15° E, 18° N) so the continents line up throughout the fade. (Corrected 2026-12-20.)
- Explain the World quiz’s small nations choice with measured map data and actual quiz outlines. Distinguish the handpicked roster from the area tiers. Refer to the checkbox as “this setting” in the closing instruction.
- Keep the web and mobile party editors in sync. Outside taps leave the draft open, and X saves through the same handler as Save. Use a globe for Countries and keep flags in the carousel.
- In the mobile party lobby, separate all settings on the same line with dashes, as in “World - 10 Countries” and “5 rounds - 60s - Team Duel”. Keep the guest summary to two lines when it fits. Check narrow phones and tablet landscape with long labels and Team Duel. (Corrected 2026-12-15.)
- Keep two-finger trackpad scrolling on the quiz globe at 35% of MapLibre’s default rate. Tune pinch zoom separately. On Leaflet, keep light pinches slower and continuous. Check for pauses and jumps throughout the glide, not just the landing level. Compare scrolling in both directions during an unfinished pinch glide with a fresh scroll from the same visible zoom. Neither the pinch target nor its velocity should carry over.

- Animate optional Edit Options rows where they appear. When changing games, resize the settings and picker together. On mobile, animate measured heights with the web timing and clip the closing list so it cannot overlap the new settings. Keep the heading and settings visible throughout selection. Open Change Map full screen and return to the draft before Save. Keep the editor mounted through the Save fade even when the server immediately acknowledges the new revision. Verify one send per rapid tap sequence. Check that Communication moves without jumping or reversing, including at the viewport height limit.
- Before building a profile or stats screen, show the owner mockups rendered in the game's real styling and let them pick; then show the real screen with sample data before porting it to mobile. Settled for the ELO tab: a 1v1 / 2v2 switch that animates what it changes; the original colourful league badges, evenly spaced, under a Leagues header, with cutoffs on hover only; leagues (badges, progress, graph bands) on 1v1 only; progress to the next league drawn on the badge bar, with no knob and no sentence; the top card sits on a gradient in the player's league colour: the gold rating with "ELO" beside it, centred as one group, and no peak line under it (the peak shows only as the "Peak" flag on the graph), a green "W" and red "L" at the two ends of one glossy bar with the win rate under it (never inside the bar), and the global rank on a ribbon hanging from the card's top right corner, coloured by how high the rank is (gold, silver, bronze, slate) with text in a dark shade of the ribbon's own colour (never black on white); on a phone the rating is left of the ribbon, at mid widths it is centred over the bar, and only on a wide screen is everything one row; no league logo or league name in the top card and never a globe emoji; ties are not shown and do not count in the win rate; the graph's buttons share one row with its title on a wide screen, its tooltip shows the change in green or red beside the rating on the same line, and its line has no yellow end dot; lay the graph header out from the tab's width, not the window's; never a hole in the middle of a row at any width (sweep the widths and measure); the ribbon stays in place when the switch flips and its width glides; nothing beside the rating may twitch while the number rolls (hold its width with a hidden copy); no second progress bar under the league badges; the site colours bare spans white (`h1, h2, h3, span, label`), so a span that must keep its parent's colour needs `color: inherit`; no per-game bars, dot separators, dropdown ladder, stacks of divider lines, uneven gaps or dashboard look. (Corrected 2026-12-15.)
- Every profile graph tooltip (XP, ELO and both rank graphs, on web and mobile) shows the change on the value's line, green when it went the good way and red when not; a rank's change is places climbed, worked out from the previous point (`profileSeries`), never the server's XP-rank `rankImprovement`. Keep metric and date selectors separate. Verify the native tooltip against web during a continuous drag and reversal. Advance the running glide before retargeting, and clamp the destination before easing. League colour bands on the graph are optional; the Peak flag stays on rating lines. The league badges are all one size: the current league gets an outline, never a larger badge. (Corrected 2026-12-15.)
- On the profile ELO card the 1v1/2v2 switch keeps its exact position whichever side is chosen (pin the top row; centre only what is below it). In one column the card is as tall as its content, never padded out by a min-height, and its text is sized for a phone first. Side by side, the summary card and the graph card are always the same height, on 2v2 too. Keep the full card height. Only on 2v2, center the rating, record bar and stats together with bounded gaps above and below the bar and values above aligned labels on web and native. When a folded section hands back its gap, set the card's gap with the same variable at a specificity no shared media rule overrides. Check empty states (no games, no 2v2 rating) with a seeded fresh player, not only a full one. (Corrected 2026-12-15.)
- When the owner asks to restyle a control "in the style of" a mockup, copy only the look and keep the control where it is unless they ask to move it. Keep the web account modal's muted red Log Out at the bottom of the Profile tab. In the mobile app, keep the original compact, muted red Log Out button on the same row as Change Name and Change Flag, immediately after Change Flag. (Corrected 2026-12-18.)
- On native, keep visited Profile and ELO graphs mounted and fade the labels separately from the cards. Check rapid tab reversals in an iOS recording for overlapping text and replayed count-ups. Switching between the Profile and ELO tabs keeps the two card frames still and fades only their contents; on entry everything that moves (count-up, league fill, colour wash) shares the count-up's length and curve, with no staggered pops or fades nested in fades. In the web account modal, stacked cards fill the height under the tabs as History does; side by side they keep their own height on a tall window and Log Out sits right under them (corrected 2026-12-18). On a phone-width card the XP total sits left of the rank ribbon; check the number and the ribbon never overlap with a 7-digit total. (Corrected 2026-12-15.)
- When the owner says a screen looks good, stop changing it: remove unpicked trial versions and fix only what they name. Profile pages scroll as one page, never through a capped inner box with its own scrollbar. The site sets `overflow: hidden` on body, so a full page needs its own wrapper with a fixed height (`100dvh`) and `overflow-y: auto`. Test scrolling with real wheel or touch input; setting `scrollTop` from code works even where a person cannot scroll. (Corrected 2026-12-15.)

---

## 12. How this file was built

This boilerplate synthesizes:
- Sean Donahoe's IJFW ("It Just F\*cking Works") principles: one install, working code, no ceremony.
- Andrej Karpathy's observations on LLM coding pitfalls (the four principles: think-first, simplicity, surgical changes, goal-driven execution).
- Boris Cherny's public Claude Code workflow (reactive pruning, keep it ~100 lines, only rules that fix real mistakes).
- Anthropic's official Claude Code best practices (explore-plan-code-commit, verification loops, context as the scarce resource).
- Community anti-sycophancy patterns (explicit banned phrases, direct-not-diplomatic).
- The AGENTS.md open standard (cross-tool portability via symlinks).

Read once. Edit sections 10 and 11 for your project. Prune the rest over time. This file gets better the more you use it.


---

## 13. WorldGuessr project overrides

These repository-specific rules are additional non-negotiables:

1. Do not auto-commit or auto-push. Commit or push only when explicitly asked.
2. Do not run web application production builds or other rebuild commands unless explicitly asked. Preserve active development servers and hot reload. Exception: quiz rebuilds need no approval. Run them whenever a change needs them: `node embed/build.mjs quiz`, and repacking the vendored quiz kit with its pinned `--frozen-lockfile` install (see the pnpm rule in section 11).

- As soon as the first username or new email account is confirmed, crossfade the native form into the welcome inside the same card or sheet. Show only “Welcome to WorldGuessr!” with the globe, without repeating the username. Keep its position during save, clip confetti to the card and keep the whole welcome under two seconds. Verify the animation in portrait and landscape recordings. (Corrected 2026-12-15.)
- On the leaderboard use a plain back arrow on web, a 12px gap to the results and equal-height controls. Slide the selections and swap time for Duos / Players in the same slot on web and native. (Corrected 2026-12-15.)
- Keep the leaderboard header compact on web and native: the red back button beside the title, one full-width ELO / 2v2 / XP row, then the time switch (Duos / Players on 2v2) with the flag filter as a small chip at the row's end (flag or globe plus chevron, never a labelled full-width pill). Every board heads its list with a centered title ("Top duos", "Top ranked players", "Most XP"...), below the Your Rank or Your duos card, kept compact (17px web, 16px on phones). Keep the ranked activity note short at 12px beside Show inactive players. Fade hover brightness both ways with background-color over a fixed medal gradient. First place keeps every other row's size: gold tint and disc only, no taller row or bigger name, score or disc (corrected 2026-12-18). Ranks 1 to 3 are gold, silver and bronze numbered discs, never medal emojis, on rows tinted in that colour with no coloured outline or edge bar. Size web medal gradients to border-box to prevent a repeated stripe at the right edge. Include the selected country in the list title ("Top ranked players in India"). Showing or hiding inactive players keeps the board up, dimmed, and slides rows to their new places; check it with the Your Rank card appearing and disappearing, a fast double tap, a failed load and a tab picked mid-switch. (Corrected 2026-12-18.)
- Never start a second `next dev` in this checkout (such as the `next-preview` launch config on 3040) while `npm run dev` is running: both write `.next` and the :3000 Next server dies. Verify against the running :3000 server instead. (Corrected 2026-12-15.)
- Blink reveals keep a short ease even at 0.1s (80ms into focus, 150ms back to blur, `blinkShortEase` in `shared/game/blink.js`); never hard-cut the panorama. (Corrected 2026-12-15.)
- Let the native game summary sheet slide up to just below the map controls. Keep the original summary and rows. Tapping a round lowers the sheet and centers the map above it.
- Check the native Blink prompt with the answer dock visible in landscape. Keep all six continents in one equal-width row on landscape phones and fade out the disabled answers before unmounting them. (Corrected 2026-12-15.)
- Before making a mobile screen, tab scene or card transparent, check every native layer behind it: expo-router 58's stack paints its container with the navigation theme background, which the root layout keeps transparent (NAV_THEME). A transition change is not done until it is seen on a device or simulator in both directions. (Corrected 2026-12-15: a tab cross-fade flashed white on opening and closing the profile.)
- Give a native bottom sheet in a `<Modal>` swipe-to-close with a react-native-gesture-handler `Gesture.Pan` inside its own `GestureHandlerRootView`, as AccountSelectSheet and InviteFriendsModal do; a PanResponder there never received the drag. Open a sheet from just below the screen at its measured height with a ~420ms ease-out, never a fast spring that overshoots. (Corrected 2026-12-18.)
- Keep native party Edit Options compact except for the prominent full-width Map selector. Group Rounds with Timer and Movement with Communication. Omit decorative row icons. Keep Show Road Labels out of party options. Only web singleplayer with WorldGuessr Addons supports it. (Corrected 2026-12-15.)
- A mobile screen that may mount hidden (a preloaded tab or route) must swap freshly loaded data in place: never key a view on loading or empty state with Reanimated entering or exiting animations, because the fade replays when the screen first shows. Preload heavy tabs after home settles, with the same params the opening tap sends. (Corrected 2026-12-15: the profile graph flickered on first open.)
- For XP, ELO and rank timeframe changes on web and native, keep the plot mounted and zoom both axes from the current frame. Check a rapid reversal and tooltip scrubbing after the zoom.
- In the quiz globe engine (`lib/globe/map.js`), ignore mouse events for 1s after a touch, because iOS follows every tap with fake mouse events that would undo the tap decision. A tap only stops the globe without picking while it spins faster than 120 px/s; its slow settling tail does not count. Work too long for one phone frame (shape triangulation, border levels, shader compiles) runs between frames through `lib/globe/background.js`, never inside a frame. Only the same gesture’s zoom blocks its pan fling. Pinch zoom coasts from the moment the pinch ends. Zooming out with most of the planet in view shrinks it in place without turning it. Check gestures in the browser pane with `requestAnimationFrame` swapped for a 16ms timer, because the pane throttles frames. (Corrected 2026-12-17.)
- Preserve the quiz globe’s rendering resolution and satellite detail when improving performance. Compare touch drags into fresh territory and across cached tiles at the same canvas size, including inertia. Check answer flashes and pinch zoom. Count slow frames as well as GPU work. Measure camera movement separately from render callbacks through finger release. Simulator results cannot establish physical phone FPS.
- Test party quiz History separately from the live end screen on web and mobile. Show the time for each find since that player's previous find or GO. For races saved without a target order, show standings only on the globe. (Corrected 2026-12-18.)
- In Game History, keep the title and game count above the “Search opponent” field and game-type filter, including when no games match.
- On mobile web and native, keep the small gold solo quiz trophy icon beside Close at the right of the sheet header. Leave the quiz name and play controls clear. On the web quiz hub, show the trophy with the localized Leaderboard label below the description when Play is on the right, or centered below Play with friends when Play is stacked. On individual web quiz pages, use “Leaderboard” on the trophy link, accessible name and dialog heading. Show the top 50. Preview a guest's qualifying place privately on the result and share image. Only submit that run after they choose to sign in to post it. Separate the title, time window and board with spacing instead of dots. Rank solo races by elapsed milliseconds. When finishers share a whole second, show all three decimal places inline on web and native (8.003s). Keep other times in whole seconds. The dialog is never a bare list: the quiz thumbnail beside the title and board, a “Last 24 hours” pill, gold, silver and bronze rank discs, flags, the player's row in gold, rows that open the profile, pulsing placeholder rows while loading, and an empty state with a trophy and Play. On web and mobile, let guests view the board and offer login where supported. On web, put a small “Sign in” link beside “Last 24 hours”. Crossfade placeholders into scores together in a fixed-height scroll area so the dialog stays still. (Corrected 2026-12-19.)
- In the quiz hub, use the continent picker below 1440px wide or 800px tall on web and native. Keep the inline continent row for roomier screens.
- For WorldGuessr forum release posts, read the old entries in components/changelog.json first. Lead with “WorldGuessr [version] is here!” or “almost here!” for previews. Use emoji headings, short feature bullets and playful challenges. Include full gameplay screenshots, skip thumbnails and avoid em dashes, invented developer stories and jokes.
- Switching modes on the quiz hub never mounts or unmounts a control. Where the continent picker meets States' inline words, keep both mounted, fade the picker and ease the words' box from the picker's height. (Corrected 2026-12-18.)
- Large windows use their space: past 1920×1080 the web quiz hub scales up as one piece (`zoom` on `.quizzesPage__layout`), and the public profile's side-by-side cards grow into a tall window's height. (Corrected 2026-12-18.)
- In saved quiz History, center only the wordmark and keep Back at its original 40px height on desktop and mobile.
- Enlarge the solo race counter and timer only on desktop web at 1000px and wider. Keep the existing size on smaller screens.
- Use the localized “Can you beat my score?” for the iOS quiz share preview. Keep Android’s result and quiz name separated by a plain hyphen. Share the full challenge and URL on both platforms.
- Use the localized “#1 worldwide today!” for earned ranks on solo quiz result cards and share images. Keep “Last 24 hours” on the leaderboard dialog.
- Keep the web menu’s NEW! badge close to Quizzes with compact padding. Center the pill on the visible letters, which sit slightly below the flex row’s center. (Corrected 2026-12-18.)
- Party login takes over idle sessions. Check actual roster seats, queues and solo play. Preserve socket verification across lobby and game resets, and report solo play only after a replay ad finishes.
- An account with no 2v2 rating shows, is matched on and starts its first rated 2v2 at 500 (`ENTRY_RATING`, through `rating2v2` in `components/utils/eloSystem.js`), never its 1v1 rating. (Corrected 2026-12-19.)
- Use the home and queue label (`twovtwo`) for the Ranked 2v2 lobby. On web, use the regular party heading and button hover effects, keep Find Match raised and keep each player's name, small flag and (Elo) on one line in two plain tiles. Show `twovtwoSoloHint` below Find Match when solo. Omit decorative backgrounds, thin outlines and separate icon animations.
- Your Party and Ranked 2v2 share the web invite dialog. With zero friends, use a tall username field and matching Share invite link button with generous spacing and no “or” or divider. Keep the dark field with its + button and sharing fixed while friends scroll. Show newly accepted friends immediately at the top, then other online friends and offline friends with “Last seen …” or “Offline” on each row. Omit column headings. Windows copies the link directly.
- Keep web friends-list names clickable without underlines. Cycle through distinct map preview coordinates before repeating and fade the preloaded panorama over the visible one.

- In Invite Friends, keep loading inside the username button, hide transient scrollbars during resizing, and show one success toast when a new friend joins automatically.

- For a code-only memory review, trace resource lifetimes across the full requested diff, skip runtime tests and separate retained objects from estimated drawing costs.

- In web and mobile Game History, strike through the original ELO loss and put “(refunded)” beside it on the same line, without repeating the amount. Keep the heading “ELO” and show 1v1 or 2v2 beside each credit in the player's ELO Refunds tab.

- On the 404 page, keep the globe and pin still. Only the eyes follow the mouse. Leave out confetti, spinning and timed changes. Label the quiz link “Try a quiz!”
- Quiz mode link previews use the full game globe on a star field, a large two-line white title and a smaller WorldGuessr logo underneath. Only Countries and Shapes have clues beside the globe (flags and country silhouettes). Show city lights at night for Capitals and state and provincial borders on the globe for States. Skip pins, floating labels, glows, menu text, 3D lettering and AI artwork. Keep the globe, title and logo inside a square crop. Localize the text and image descriptions in all five languages. Keep the hub globe neutral and regional previews focused on one highlighted region or capital pin.
