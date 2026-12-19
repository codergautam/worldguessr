# Support agent API

Endpoints under `/api/support/` that let an agent answer the support inbox. All are `POST` with a JSON body.

- **Agent routes** need the header `x-support-key: $SUPPORT_AGENT_KEY`. With the env var unset they answer 503.
- **Approval routes** (`pending`, `decide`) use the same key. The agent calls `decide` only after the owner's signed APPROVE or REJECT email, never from a model tool, so nothing that hands an account to someone finishes without a person.
- Calls that read or change an account write a `SupportAction` row, refusals included.

## Who sent the email: `rawHeaders`

The From line proves nothing: it can be forged, and gmail.com and outlook.com still deliver forged mail (DMARC `p=none`). So every route that needs to know the sender takes **`rawHeaders`**: the incoming email's raw header block, exactly as the mailbox stores it (IMAP `BODY.PEEK[HEADER]`).

The API trusts only Purelymail's own verdict: the topmost `Authentication-Results` header, from `purelymail.com`, above every `Received` line. The sender counts as **verified** when that verdict shows `dmarc=pass` for exactly the From address, or, for domains with no DMARC record, a `dkim=pass` from the From domain. SPF alone never counts. The From line must be one plain mailbox (no second address hidden in a display name or comment). Checked against 204 real support emails: 201 verify; the other three get the code path.

**Owner** below means: verified, and the From address is the address on the account (case, plus-tags and Gmail dots ignored).

## Routes

| Route | Who | What it does |
|---|---|---|
| `lookupAccount` | agent | `{ username \| email \| accountId \| appleId \| crazyGamesId, rawHeaders? }`. Up to 5 accounts: login methods, masked email, `requesterOwnsAccount` (true only for the owner), ban state with its public note, name-change state and cooldown, deletion date, stats, daily streak. With one match it adds public moderation history, name requests and the last 30 daily scores. Lookup **by email** works only when the owner of that address is asking (`403 emailLookupNotAllowed` otherwise). Never returns the raw email, secret, internal reasons or moderator names. |
| `scheduleDeletion` | owner | `{ accountId, rawHeaders }`. The normal 30-day deletion, applied at once; logging in before then restores it. |
| `exportData` | owner | `{ accountId, rawHeaders }`. Mails a gzipped JSON export of the player's data to the account's address; the agent gets back only where it went. Once per account per day. `413 exportTooLarge` above about 7 MB: a person sends it. |
| `fileReport` | owner | `{ accountId, rawHeaders, reportedUsername, reason: 'cheating' \| 'inappropriate_username' \| 'other', description }`. Files a normal report against a multiplayer game the two shared in the last 30 days. Cheating and other reports need exactly one such game (`409 multipleSharedGames` otherwise, so moderators never get the wrong match); username reports use the latest eligible match and can also use older shared games where the target played under their current username. `404 noSharedGame` when there is none. 5 an hour per reporter, as in-game. |
| `emailChangeStart` | agent | `{ accountId, newEmail, rawHeaders, canReachCurrentEmail?, note? }`. Owner asking: applied at once, both addresses get a notice (`status: 'applied'`). `canReachCurrentEmail: true`: one code goes to the account's current address (`'code_sent'`, `codeSentTo` is that address masked). Current address lost: the new address asking (verified) goes to staff, no code (`'awaiting_approval'`); anyone else gets one code at the new address (`'code_sent'`). `409 emailInUse` when another account has the address (never says which). `409 crazyGamesAccount` for CrazyGames-only accounts: a person handles those. At most 3 unproven requests per account and per inbox (Gmail spellings count as one) a day, and 30 code mails an hour overall; the owner is never capped. |
| `emailChangeConfirm` | agent | `{ requestId, code }`. A right code sent to the current address applies the change, both addresses get a notice (`'applied'`). A right code sent to the new address sends the request to staff (`'awaiting_approval'`). Five wrong codes end it. |
| `linkLoginStart` | agent | `{ fromAccountId, toAccountId, login: 'apple', rawHeaders, note }`. Moves a Sign in with Apple login to another account (an accidental new Apple account). Always waits for staff; `mode: 'self'` only when the sender owns the RECEIVING account. Progress is never merged. Refused if the source account is banned. |
| `requestStatus` | agent | `{ requestId }`: `code_sent`, `awaiting_approval`, `applying`, `applied`, `rejected` or `expired`. |
| `restoreCountryStreak` | person | `{ username, streak, mode? }`, mode `classic` (default, guess on the world map), `countryGuessr` (pick the country) or `continent`. Gives back that streak, lost to a bug. The value waits on the account; the first web or app client that logs in claims it once (`api/claimCountryStreak`) and overwrites the streak stored on that device. Calling again before the claim replaces the value. Mods do the same from the mod dashboard (Restore Streak on a user, logged in the audit log). The agent has no tool for this. |
| `pending` | approval | Requests waiting for approval, with the agent's note and whether the sender was verified (`requesterVerified`, `mode`). |
| `decide` | approval | `{ requestId, decision: 'approve' \| 'reject', decidedBy? }`. Approve re-checks everything and refuses with `accountChanged` if the account's address changed since the request. An approved handover signs the account out everywhere and mails the previous address. Requests older than 14 days can only be rejected and drop out of `pending`. |

## Rules for the agent

- Always pass `rawHeaders`. Never act on an account for a sender the API did not verify as its owner; say what the player can do instead (write from the account's address, or start an email change).
- Reply to the From address, never to Reply-To.
- Tell a player which address their account uses only as the masked form, and only when they are the owner.
- Changing the email also changes Google sign-in: afterwards the player signs in with the new address.
- We do not merge accounts. We can make a login open the account the player chooses (email change, Apple move).
- Never promise an unban, a merge or a restored streak. The country streak lives on the player's device; only a person can restore it (`restoreCountryStreak`).
- Bans are appealed on Discord (`#appeal-game-ban`). This API cannot change a ban.
- CrazyGames-only accounts are out of scope for now: hand them to a person.

## Running the agent

`scripts/support-agent/` is the loop that uses these routes: it reads support@ over IMAP, answers each new email with Claude Opus 5.5 on Amazon Bedrock (`anthropic.claude-opus-5-5`, AWS credentials from the default chain) and the routes above, and moves everything it cannot settle to the **Needs reply** folder, unread and flagged. That covers escalations, model refusals, turns without a decision, and emails that fail 3 times. Routine follow-ups can be answered regardless of thread length. In staff-handled threads the agent can answer questions and file explicitly requested username reports but cannot change accounts or request approvals. Backlog processing skips messages already answered in Sent and considers newer follow-ups separately. Business mail is forwarded to the owner. Requests that need approval are emailed to the owner; a signed reply starting with APPROVE or REJECT applies the decision and tells the player.

```sh
SUPPORT_AGENT_DRY_RUN=1 node scripts/support-agent/index.mjs   # one pass, changes nothing, prints replies
node scripts/support-agent/index.mjs                            # poll every 2 minutes
```

Env (see the header of `scripts/support-agent/index.mjs`): `SUPPORT_IMAP_PASSWORD`, `SUPPORT_API_URL`, `SUPPORT_AGENT_KEY`, AWS credentials for Bedrock (default chain; `AWS_REGION`, default us-east-1), and optionally `SUPPORT_OWNER_EMAIL` (default gautam@worldguessr.com). Node 20+.
