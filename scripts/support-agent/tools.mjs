/**
 * The tools the support agent may call, and their executors.
 *
 * Trust boundary: the email being answered is attacker-controlled text. The
 * model never supplies proof of who wrote it: every account-changing API call
 * gets the email's raw headers attached HERE (the API verifies the sender's
 * DKIM/DMARC verdict itself). Mail goes only to the sender of the email, to
 * the owner (business forwards, approval asks), or nowhere.
 */

const obj = (properties, required = Object.keys(properties)) => ({
  type: 'object', properties, required, additionalProperties: false,
});
const s = (description) => ({ type: 'string', description });

export const TOOLS = [
  {
    name: 'lookup_account',
    description: 'Find a WorldGuessr account. Returns login methods, a masked email, whether the sender of this email verifiably owns it (requesterOwnsAccount), ban state with its public note, name-change state, deletion date, stats and recent daily scores. Lookup by email only works for the owner of that address.',
    input_schema: obj({ by: { type: 'string', enum: ['username', 'email', 'accountId'], description: "accountId only for a 24-character hex id from an earlier result; a player's name is a username." }, value: s('The username, email address or 24-character account id.') }),
  },
  {
    name: 'schedule_deletion',
    description: 'Schedule the 30-day account deletion (logging in before then restores it). Only works when the sender owns the account.',
    input_schema: obj({ accountId: s('Account id from lookup_account.') }),
  },
  {
    name: 'export_data',
    description: 'Mail the player a copy of their data (GDPR access request) to the address on the account. Only works when the sender owns the account. Once a day.',
    input_schema: obj({ accountId: s('Account id from lookup_account.') }),
  },
  {
    name: 'file_report',
    description: 'File a moderation report from the sender against another player they shared a multiplayer game with in the last 30 days. Only works when the sender owns the reporting account. Cheating and other reports need exactly one shared game (multipleSharedGames otherwise); username reports work with any shared game.',
    input_schema: obj({
      accountId: s("The sender's own account id."),
      reportedUsername: s('Username of the reported player.'),
      reason: { type: 'string', enum: ['cheating', 'inappropriate_username', 'other'] },
      description: s('What happened, in under 400 characters, in English.'),
    }),
  },
  {
    name: 'email_change_start',
    description: "Move an account to a new email address. If the sender owns the account it applies at once. If the player can still open the account's current address, a 6-digit code goes there and the right code applies the change. If they lost that address, it goes to the owner's approval (with a code to the new address first unless the email came from it). On code_sent, ask the player to reply with the code from the address in codeSentTo, then call email_change_confirm.",
    input_schema: obj({
      accountId: s('Account id from lookup_account.'),
      newEmail: s('The address the player wants.'),
      canReachCurrentEmail: { type: 'boolean', description: 'false only when the player said they can no longer open the address on the account (lost, closed, a school address they left). Otherwise true.' },
      note: s('For the human approver: why you believe this player owns the account.'),
    }),
  },
  {
    name: 'email_change_confirm',
    description: 'Confirm an email change with the 6-digit code the player received and sent back. Answers applied (done: tell them to sign in with the new address) or awaiting_approval.',
    input_schema: obj({ requestId: s('From email_change_start (shown in the thread history).'), code: s('The digits the player sent.') }),
  },
  {
    name: 'link_apple_login',
    description: 'Ask to move a Sign in with Apple login from an accidental new account to the account the player wants it to open. Always needs the owner\'s approval; progress is never merged.',
    input_schema: obj({
      fromAccountId: s('The account that currently has the Apple login.'),
      toAccountId: s('The account it should open.'),
      note: s('For the human approver: why you believe both accounts are this player\'s.'),
    }),
  },
  {
    name: 'request_status',
    description: 'Status of an email change or Apple move: code_sent, awaiting_approval, applying, applied, rejected or expired.',
    input_schema: obj({ requestId: s('The request id.') }),
  },
  {
    name: 'ask_owner_approval',
    description: 'Email the owner to approve a request that is awaiting_approval. Call it right after a start call returns awaiting_approval, then tell the player it is with the team.',
    input_schema: obj({ requestId: s('The request id.'), summary: s('Two or three plain sentences for the owner: who, what, and the evidence.') }),
  },
  {
    name: 'send_reply',
    description: 'Send your reply to the sender of this email, in their language. Plain text, warm, short, no promises the tools did not confirm. Pass requestId when the reply is about a pending request so a later reply can be matched to it.',
    input_schema: obj({ text: s('The full reply body, including greeting and sign-off "The WorldGuessr Support Team".'), requestId: { type: ['string', 'null'], description: 'Pending request this reply is about, or null.' } }),
  },
  {
    name: 'forward_to_owner',
    description: 'Forward a business email (partnerships, embedding/listing requests, acquisitions, advertising deals, press, legal) to the owner. Do not reply to the sender.',
    input_schema: obj({ reason: s('One line: what the sender wants.') }),
  },
  {
    name: 'escalate_to_human',
    description: 'Hand this thread to a person and stop: anything you cannot resolve with the tools or the policy, or that needs judgment (bugs, data errors, legal or privacy requests about someone else, angry or unclear mail). The thread moves to the human queue and you will never answer it again.',
    input_schema: obj({ reason: s('One line for the person: what is needed.'), holdingReply: { type: ['string', 'null'], description: 'Optional short reply telling the sender a person will follow up, or null for none.' } }),
  },
  {
    name: 'no_reply',
    description: 'Close without replying: spam, cold sales, automated notices, bounces, empty mail, or a "thanks"/"ok" that needs no answer.',
    input_schema: obj({ reason: s('One line.') }),
  },
].map((t) => ({ ...t, strict: true }));

export const FINAL_TOOLS = new Set(['send_reply', 'forward_to_owner', 'escalate_to_human', 'no_reply']);
const WRITE_TOOLS = new Set(['schedule_deletion', 'export_data', 'file_report', 'email_change_start', 'email_change_confirm', 'link_apple_login']);

/**
 * Calls the WorldGuessr support API. Never throws. The HTTP code is
 * `httpStatus` (the body has its own `status` field, e.g. a request's state).
 */
export function makeApi({ baseUrl, key }) {
  return async (route, body) => {
    try {
      const res = await fetch(`${baseUrl}/api/support/${route}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-support-key': key },
        body: JSON.stringify(body),
      });
      const json = await res.json().catch(() => ({}));
      return { ...json, httpStatus: res.status };
    } catch (e) {
      return { httpStatus: 0, error: `network: ${e.message}` };
    }
  };
}

/**
 * Executor for one email. `effects` collects what the loop must do after the
 * model is finished (reply, forward, escalate, approval asks), so nothing is
 * mailed until the model's turn is complete and validated.
 */
export function makeExecutor({ api, inbound, dryRun, holdWrites = false }) {
  const effects = { reply: null, forward: null, escalate: null, noReply: null, approvals: [] };
  const withHeaders = (body) => ({ ...body, rawHeaders: inbound.rawHeaders });

  const run = async (name, input) => {
    // Backlog: this email waited weeks, so nothing is changed until the
    // player confirms they still want it. Checked first, so a backlog dry run
    // drafts the same "do you still want this?" reply.
    if (holdWrites && WRITE_TOOLS.has(name)) return { held: true, note: 'Not done. This email waited a long time: apologise for the late reply and ask whether they still want this done. It will be done when they reply yes.' };
    // A dry run must draft the replies the live run would send, so the model
    // is told to treat the skipped write as done rather than as a failure.
    if (dryRun && WRITE_TOOLS.has(name)) return { success: true, dryRun: true, note: 'Dry run: treat this as done. Nothing was changed.' };
    switch (name) {
      case 'lookup_account':
        return api('lookupAccount', withHeaders({ [input.by]: input.value }));
      case 'schedule_deletion':
        return api('scheduleDeletion', withHeaders({ accountId: input.accountId }));
      case 'export_data':
        return api('exportData', withHeaders({ accountId: input.accountId }));
      case 'file_report':
        return api('fileReport', withHeaders(input));
      case 'email_change_start':
        return api('emailChangeStart', withHeaders(input));
      case 'email_change_confirm':
        return api('emailChangeConfirm', input);
      case 'link_apple_login':
        return api('linkLoginStart', withHeaders({ ...input, login: 'apple' }));
      case 'request_status':
        return api('requestStatus', input);
      case 'ask_owner_approval': {
        const st = await api('requestStatus', { requestId: input.requestId });
        if (st.status !== 'awaiting_approval') return { error: `Request is ${st.status || st.error}, not awaiting approval.` };
        effects.approvals.push({ ...input, kind: st.kind });
        return { queued: true };
      }
      case 'send_reply':
        if (effects.reply) return { error: 'Only one reply per email.' };
        effects.reply = input;
        return { queued: true };
      case 'forward_to_owner':
        effects.forward = input;
        return { queued: true };
      case 'escalate_to_human':
        effects.escalate = input;
        return { queued: true };
      case 'no_reply':
        effects.noReply = input;
        return { queued: true };
      default:
        return { error: `Unknown tool ${name}` };
    }
  };
  return { run, effects };
}
