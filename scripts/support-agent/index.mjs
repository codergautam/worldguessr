#!/usr/bin/env node
/**
 * WorldGuessr support agent: reads support@ over IMAP, answers each new email
 * with Claude and the support API (api/support/*), and moves anything it
 * cannot settle to the "Needs reply" folder for a person. See agent.mjs.
 *
 *   node scripts/support-agent/index.mjs          poll forever
 *   node scripts/support-agent/index.mjs --once   one pass, then exit
 *   node scripts/support-agent/index.mjs --backlog
 *       one pass over the unread mail in "Needs reply": changes no account
 *       (actions are asked about first) and moves answered mail out.
 *
 * Env:
 *   SUPPORT_IMAP_PASSWORD   required. The mailbox password (never logged).
 *   SUPPORT_API_URL         required. e.g. https://api.worldguessr.com
 *   SUPPORT_AGENT_KEY       required. Same value as on the API server.
 *   SUPPORT_STAFF_SECRET    a staff account's session secret, used ONLY to apply
 *                           a change after the owner approves it by a signed email.
 *                           Unset: approval replies are refused and requests stay pending.
 *   SUPPORT_OWNER_EMAIL     business forwards and approval asks go here.
 *                           Default gautam@worldguessr.com.
 *   SUPPORT_IMAP_USER       default support@worldguessr.com
 *   SUPPORT_IMAP_HOST / SUPPORT_SMTP_HOST   default imap/smtp.purelymail.com
 *   SUPPORT_AGENT_DRY_RUN=1 one pass that reads and thinks but changes nothing:
 *                           write tools are skipped, replies are only printed.
 *   SUPPORT_POLL_SECONDS    default 120
 *   Anthropic credentials as the SDK reads them (ANTHROPIC_API_KEY, ...).
 *
 * Needs Node 20+.
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import Anthropic from '@anthropic-ai/sdk';
import { openMailbox, HUMAN_FOLDER } from './mailbox.mjs';
import { makeApi } from './tools.mjs';
import { makeAgent } from './agent.mjs';

const env = (name, fallback) => {
  const v = process.env[name];
  if (v) return v;
  if (fallback === undefined) throw new Error(`${name} is required`);
  return fallback;
};
const config = {
  user: env('SUPPORT_IMAP_USER', 'support@worldguessr.com'),
  pass: env('SUPPORT_IMAP_PASSWORD'),
  host: env('SUPPORT_IMAP_HOST', 'imap.purelymail.com'),
  smtpHost: env('SUPPORT_SMTP_HOST', 'smtp.purelymail.com'),
  apiUrl: env('SUPPORT_API_URL').replace(/\/$/, ''),
  apiKey: env('SUPPORT_AGENT_KEY'),
  staffSecret: process.env.SUPPORT_STAFF_SECRET || null,
  owner: env('SUPPORT_OWNER_EMAIL', 'gautam@worldguessr.com').toLowerCase(),
  dryRun: process.env.SUPPORT_AGENT_DRY_RUN === '1',
  pollMs: Number(env('SUPPORT_POLL_SECONDS', '120')) * 1000,
};
config.backlog = process.argv.includes('--backlog');
config.folder = config.backlog ? HUMAN_FOLDER : 'INBOX';
// A backlog run covers the whole folder in one pass.
const PER_PASS = config.backlog ? 500 : 20;

const here = path.dirname(fileURLToPath(import.meta.url));
const log = (...a) => console.log(new Date().toISOString(), ...a);
const mail = openMailbox(config);
await mail.connect();
// The house tone comes from the team's own past replies, read fresh at startup.
const styleSamples = await mail.styleSamples();
const agent = makeAgent({
  mail,
  claude: new Anthropic(),
  api: makeApi({ baseUrl: config.apiUrl, key: config.apiKey }),
  config,
  system: fs.readFileSync(path.join(here, 'prompt.md'), 'utf8'),
  styleSamples,
  log,
});
log(`support agent up${config.backlog ? ' (BACKLOG)' : ''}${config.dryRun ? ' (DRY RUN, one pass)' : ''}, owner ${config.owner}, ${styleSamples.length} style samples`);
// A dry run changes nothing in the mailbox, so a second pass would redo the same emails.
if (config.dryRun || config.backlog || process.argv.includes('--once')) {
  await agent.pass(PER_PASS);
  await mail.close();
} else {
  for (;;) {
    try { await agent.pass(PER_PASS); } catch (e) { log('pass failed:', e?.message); }
    await new Promise((r) => setTimeout(r, config.pollMs));
  }
}
