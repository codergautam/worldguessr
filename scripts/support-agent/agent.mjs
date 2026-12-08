import { HUMAN_FOLDER, AGENT_HEADER } from './mailbox.mjs';
import { TOOLS, FINAL_TOOLS, makeExecutor } from './tools.mjs';
import { verifySender } from '../../serverUtils/support/verifySender.js';

/**
 * The support agent's decisions for one pass over the inbox. Everything it
 * cannot settle goes to the human folder ("Needs reply"), unread and flagged:
 * an escalation, a model refusal, a turn with no decision, an email that keeps
 * failing, an unverifiable approval reply, any thread a person already owns,
 * and a thread where the agent has already replied MAX_AGENT_REPLIES times.
 *
 * Dependencies are passed in (mailbox, Claude client, support API) so the
 * decisions can be tested without a real inbox.
 */
export const MODEL = 'claude-opus-5-5';
const MAX_TOOL_ROUNDS = 10;
const MAX_FAILURES = 3;
// After this many agent replies in one thread, a person takes the next email.
const MAX_AGENT_REPLIES = 3;
const HISTORY_FOR_MODEL = 6;

const reSubject = (s) => (/^re:/i.test(s) ? s : `Re: ${s || 'Your WorldGuessr support request'}`);
const header = (m, name) => {
  const v = m.headers?.get(name);
  return v == null ? null : String(v);
};

/**
 * `styleSamples`: replies the team wrote by hand (mailbox.styleSamples). They
 * are sent as a second system block after the policy, so the agent copies the
 * house tone from real mail rather than from instructions about tone.
 */
export function makeAgent({ mail, claude, api, config, system, styleSamples = [], log = () => {} }) {
  const systemBlocks = [{ type: 'text', text: system }];
  if (styleSamples.length) {
    systemBlocks.push({
      type: 'text',
      text: `## Style reference\n\nPast replies written by the WorldGuessr support team. Write in this house style: the same greeting, opening line, structure, level of formality and sign-off. Take facts only from the tools and the policy above, never from these examples.\n\n${styleSamples.map((s, i) => `--- Example ${i + 1}\n${s}`).join('\n\n')}`,
    });
  }
  systemBlocks[systemBlocks.length - 1].cache_control = { type: 'ephemeral' };
  const failures = new Map(); // uid -> count, for this process

  /** The whole earlier thread, oldest first. Checks use all of it; the model reads the last few. */
  // Includes our replies TO this email: an original email carries no
  // references, so without them a reply already sent to it would be invisible.
  async function threadHistory(inbound) {
    const [mine, theirs, replies] = await Promise.all([
      inbound.refs.length ? mail.byMessageIds('Sent', inbound.refs) : [],
      inbound.refs.length ? mail.byMessageIds('INBOX', inbound.refs) : [],
      mail.repliesTo('Sent', inbound.messageId),
    ]);
    const seen = new Set();
    return [...mine, ...theirs, ...replies]
      .filter((m) => !seen.has(m.messageId) && seen.add(m.messageId))
      .sort((a, b) => (a.date || 0) - (b.date || 0));
  }

  const agentReplies = (history) => history.filter((m) => m.folder === 'Sent' && header(m, AGENT_HEADER)).length;

  /**
   * A person owns the thread: part of it is in the human folder, or someone
   * replied in it by hand. In a backlog run the whole folder is the human
   * folder, so only a hand-written reply counts.
   */
  async function humanOwns(inbound, history) {
    const handReply = history.some((m) => m.folder === 'Sent' && !header(m, AGENT_HEADER));
    if (config.backlog || handReply || !inbound.refs.length) return handReply;
    const [parked, laterParked] = await Promise.all([
      mail.byMessageIds(HUMAN_FOLDER, inbound.refs),
      mail.referencing(HUMAN_FOLDER, inbound.refs),
    ]);
    return parked.length > 0 || laterParked.length > 0;
  }

  function historyText(history) {
    if (!history.length) return 'No earlier messages in this thread.';
    return history.slice(-HISTORY_FOR_MODEL).map((m) => {
      const who = m.folder === 'Sent' ? 'US (support)' : `THEM (${m.from})`;
      const req = header(m, 'x-wg-support-request');
      return `--- ${who}, ${m.date?.toISOString?.() || ''}${req ? `, about requestId ${req}` : ''}\n${m.text.slice(0, 3000)}`;
    }).join('\n\n');
  }

  /** Runs the model over one email. Resolves to the collected effects. */
  async function think(inbound, history, followUps, personsThread = false) {
    const exec = makeExecutor({ api, inbound, dryRun: config.dryRun, holdWrites: !!config.backlog || personsThread });
    const asText = (m) => `From: ${m.from}\nSubject: ${m.subject}\nDate: ${m.date?.toISOString?.() || ''}\n\n${m.text.slice(0, 8000) || '(empty)'}`;
    const later = followUps.length
      ? `\n\nLater emails from the same sender in this thread, also unanswered. Treat them and the email above as one request and answer them together:\n\n${followUps.map(asText).join('\n\n---\n\n')}`
      : '';
    const backlogNote = personsThread
      ? '\n\nA person on the WorldGuessr team already answered in this thread, so you do not reply here. If the new email is business (see the policy), call forward_to_owner. If it is only a thank-you, an acknowledgement or a sign-off that needs nothing more, call no_reply. For anything else call escalate_to_human with holdingReply null.'
      : config.backlog
        ? '\n\nThis email waited a long time without an answer. Change nothing now: answer what you can from lookups, and for anything that needs an action, apologise for the late reply and ask whether they still want it done.'
        : '';
    const messages = [{
      role: 'user',
      content: `Thread history:\n${historyText(history)}\n\nNew email\n${asText(inbound)}${later}${backlogNote}`,
    }];
    for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
      const response = await claude.beta.messages.create({
        model: MODEL,
        max_tokens: 16000,
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
        output_config: { effort: 'medium' },
        system: systemBlocks,
        tools: TOOLS,
        messages,
      });
      if (response.stop_reason === 'refusal') return { ...exec.effects, escalate: { reason: 'The model declined this email.', holdingReply: null } };
      const calls = response.content.filter((b) => b.type === 'tool_use');
      if (!calls.length) break;
      messages.push({ role: 'assistant', content: response.content });
      const results = [];
      for (const call of calls) {
        const result = await exec.run(call.name, call.input);
        log(`  tool ${call.name}`, JSON.stringify(call.input).slice(0, 200), '->', JSON.stringify(result).slice(0, 300));
        results.push({ type: 'tool_result', tool_use_id: call.id, content: JSON.stringify(result) });
      }
      messages.push({ role: 'user', content: results });
      if (calls.some((c) => FINAL_TOOLS.has(c.name))) break;
    }
    const e = exec.effects;
    if (!e.reply && !e.forward && !e.escalate && !e.noReply) {
      return { ...e, escalate: { reason: 'The agent finished without deciding what to do.', holdingReply: null } };
    }
    return e;
  }

  function sendOrDraft(message) {
    if (config.dryRun) {
      log(`  DRY RUN, would send to ${message.to}: ${message.subject}\n${message.text}`);
      return null;
    }
    return mail.send(message);
  }

  /**
   * Carries out what the model decided, in a fixed order. `followUps` are the
   * sender's later emails in the same thread: the reply goes under the newest
   * one, and every email in the group is filed the same way.
   */
  async function act(inbound, effects, followUps = []) {
    const latest = followUps.at(-1) || inbound;
    const group = [inbound, ...followUps];
    for (const a of effects.approvals) {
      await sendOrDraft({
        to: config.owner,
        subject: `Approve? ${a.kind === 'linkLogin' ? 'Apple login move' : 'Email change'} for ${inbound.from}`,
        text: `${a.summary}\n\nRequest ${a.requestId}. Reply APPROVE or REJECT as the first word.\n\nTheir email:\n${inbound.text.slice(0, 2000)}`,
        extraHeaders: {
          'x-wg-approval': a.requestId,
          'x-wg-player-address': inbound.from,
          'x-wg-player-message-id': inbound.messageId || '',
          'x-wg-player-subject': inbound.subject.replace(/[\r\n]+/g, ' ').slice(0, 200),
        },
      });
    }
    if (effects.forward) {
      await sendOrDraft({
        to: config.owner,
        subject: `Fwd: ${inbound.subject}`,
        text: `${effects.forward.reason}\n\n---------- Forwarded by the support agent ----------\nFrom: ${inbound.from}\nDate: ${inbound.date?.toISOString?.() || ''}\nSubject: ${inbound.subject}\n\n${inbound.text}`,
      });
    }
    const replyText = effects.forward || effects.noReply ? null : (effects.reply?.text || effects.escalate?.holdingReply);
    if (replyText) {
      await sendOrDraft({
        to: inbound.from,
        subject: reSubject(inbound.subject),
        text: replyText,
        inReplyTo: latest.messageId,
        references: latest.refs,
        extraHeaders: effects.reply?.requestId ? { 'x-wg-support-request': effects.reply.requestId } : {},
      });
    }
    if (config.dryRun) return;
    if (effects.escalate) log(`  to Needs reply: ${effects.escalate.reason}`);
    for (const m of group) {
      if (effects.escalate) await mail.toHuman(m);
      else await mail.markHandled(m, !!replyText);
    }
  }

  /** The owner answering an approval ask. Deterministic: no model involved. */
  async function handleApproval(inbound, ask) {
    const requestId = header(ask, 'x-wg-approval');
    const word = (inbound.text.match(/[a-z]+/i) || [''])[0].toLowerCase();
    const decision = ['approve', 'approved', 'yes'].includes(word) ? 'approve'
      : ['reject', 'rejected', 'no'].includes(word) ? 'reject' : null;
    const answerOwner = (text) => sendOrDraft({ to: config.owner, subject: reSubject(inbound.subject), text, inReplyTo: inbound.messageId, references: inbound.refs });

    if (!decision) {
      await answerOwner('Start your reply with APPROVE or REJECT.');
    } else if (!config.staffSecret) {
      await answerOwner('SUPPORT_STAFF_SECRET is not set, so I cannot apply decisions. The request is still pending.');
    } else if (!config.dryRun) {
      const st = await api('requestStatus', { requestId });
      const result = await api('decide', { secret: config.staffSecret, requestId, decision });
      await answerOwner(result.success ? `Done: request ${requestId} is ${result.status}.` : `Could not ${decision}: ${result.error || result.httpStatus}.`);
      const player = header(ask, 'x-wg-player-address');
      if (result.success && player) {
        const signOut = 'You will need to sign in again on your devices.';
        const text = result.status !== 'applied'
          ? 'Hi,\n\nWe could not confirm this change, so your account stays as it was. If you think this is a mistake, reply to this email.'
          : st.kind === 'linkLogin'
            ? `Hi,\n\nDone: Sign in with Apple now opens your account. ${signOut}`
            : `Hi,\n\nDone: your account now uses ${st.newEmail || 'the new address'}. Sign in with that address from now on. ${signOut}`;
        await mail.send({
          to: player,
          subject: reSubject(header(ask, 'x-wg-player-subject') || ''),
          inReplyTo: header(ask, 'x-wg-player-message-id') || null,
          text: `${text}\n\nThe WorldGuessr Support Team`,
        });
      }
    }
    if (!config.dryRun) await mail.markHandled(inbound, true);
  }

  async function processOne(inbound, done = new Set()) {
    log(`email ${inbound.uid} from ${inbound.from}: ${inbound.subject}`);
    // Our own mail (and bounces of it) is never answered.
    if (!inbound.from || inbound.from === config.user.toLowerCase() || header(inbound, AGENT_HEADER)) {
      if (!config.dryRun) await mail.markHandled(inbound, false);
      return 'own';
    }
    const history = await threadHistory(inbound);

    // The owner answering an approval ask, proven by the email's signature.
    const ask = history.find((m) => m.folder === 'Sent' && header(m, 'x-wg-approval'));
    if (ask && inbound.from === config.owner) {
      const sender = verifySender(inbound.rawHeaders);
      if (sender.verified && sender.email === config.owner) {
        await handleApproval(inbound, ask);
        return 'approval';
      }
      log('  approval reply failed the signature check; to Needs reply');
      if (!config.dryRun) await mail.toHuman(inbound);
      return 'human';
    }

    // A second backlog run must not answer a thread it already answered (its
    // escalations would get a second holding reply). They stay where they are.
    if (config.backlog && agentReplies(history)) {
      log('  already answered by the agent; left in Needs reply');
      return 'human';
    }
    // A conversation still going after a few agent replies needs a person,
    // not another polite answer.
    if (agentReplies(history) >= MAX_AGENT_REPLIES) {
      log(`  ${MAX_AGENT_REPLIES} agent replies already in this thread; to Needs reply`);
      if (!config.dryRun) await mail.toHuman(inbound);
      return 'human';
    }
    // The sender's later unanswered emails in this thread ("any news?", the
    // detail they forgot) are answered together with this one.
    const followUps = (await mail.followUps(config.folder || 'INBOX', inbound.messageId))
      .filter((m) => m.uid !== inbound.uid && m.from === inbound.from);
    for (const m of followUps) done.add(m.uid);

    // In a thread a person already answered, the agent never replies. It may
    // only forward business mail to the owner or close a plain thank-you;
    // anything else goes to the people running the thread.
    if (await humanOwns(inbound, history)) {
      const effects = await think(inbound, history, followUps, true);
      if (effects.forward || effects.noReply) {
        log(`  person's thread, ${effects.forward ? 'forwarded to the owner' : 'closed'}`);
        await act(inbound, { approvals: [], forward: effects.forward, noReply: effects.noReply || null }, followUps);
        return 'agent';
      }
      log('  a person owns this thread; to Needs reply');
      if (!config.dryRun) for (const m of [inbound, ...followUps]) await mail.toHuman(m);
      return 'human';
    }
    await act(inbound, await think(inbound, history, followUps), followUps);
    return 'agent';
  }

  async function pass(limit) {
    const batch = await mail.unread(limit, config.folder);
    const done = new Set(); // follow-ups already answered with an earlier email this pass
    for (const inbound of batch) {
      if (done.has(inbound.uid)) continue;
      try {
        await processOne(inbound, done);
        failures.delete(inbound.uid);
      } catch (e) {
        const n = (failures.get(inbound.uid) || 0) + 1;
        failures.set(inbound.uid, n);
        log(`  failed on email ${inbound.uid} (${n}/${MAX_FAILURES}):`, e?.message);
        // Left unread for a retry; after repeated failures a person takes it.
        if (n >= MAX_FAILURES && !config.dryRun) {
          await mail.toHuman(inbound).catch(() => {});
          failures.delete(inbound.uid);
        }
      }
    }
    return batch.length;
  }

  return { processOne, pass };
}
