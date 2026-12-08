import { randomUUID } from 'crypto';
import { ImapFlow } from 'imapflow';
import nodemailer from 'nodemailer';
import { simpleParser } from 'mailparser';

/**
 * The support mailbox over IMAP (read, move, flag, save to Sent) and SMTP
 * (send). All thread state lives in the mailbox itself:
 *  - handled inbound mail is \Seen (and \Answered when it got a reply);
 *  - a thread a person owns lives in the HUMAN folder;
 *  - mail the agent sends carries X-WG-Support-Agent, plus X-WG-Support-Request
 *    (an API request id) or X-WG-Approval (an approval ask), so a later reply
 *    in the thread can be tied back to it through In-Reply-To / References.
 */
export const HUMAN_FOLDER = 'Needs reply';
export const AGENT_HEADER = 'x-wg-support-agent';

/**
 * A sent reply reduced to what the team wrote: the quoted email below it
 * (Gmail/Apple "On ... wrote:", Outlook's rule line and From block, ">"
 * lines) is cut, and addresses are masked. Null when little is left.
 */
export function ownWords(text) {
  const cut = String(text || '').split(/\n(?:On .{3,120}wrote:|Le .{3,120}a écrit|Am .{3,120}schrieb|-{2,} ?Original Message|_{10,}|From: .+\nSent: )/)[0];
  const lines = cut.split('\n').filter((l) => !l.startsWith('>'));
  const body = lines.join('\n').replace(/[^\s@<>()]+@[^\s@<>()]+\.[a-z]{2,}/gi, '[email]').replace(/\n{3,}/g, '\n\n').trim();
  return body.length >= 120 && body.length <= 1800 ? body : null;
}

export function openMailbox({ host, smtpHost, user, pass, fromName = 'WorldGuessr Support' }) {
  const imap = new ImapFlow({ host, port: 993, secure: true, auth: { user, pass }, logger: false });
  const smtp = nodemailer.createTransport({ host: smtpHost, port: 465, secure: true, auth: { user, pass } });

  async function inFolder(folder, fn) {
    const lock = await imap.getMailboxLock(folder);
    try { return await fn(); } finally { lock.release(); }
  }

  /** Parsed message: ids, headers, text body, and the raw header block for sender checks. */
  async function parse(msg) {
    const raw = msg.source.toString('utf8');
    const parsed = await simpleParser(msg.source);
    const refs = [parsed.inReplyTo, ...(Array.isArray(parsed.references) ? parsed.references : [parsed.references])]
      .filter(Boolean).flatMap((r) => String(r).split(/\s+/)).filter(Boolean);
    return {
      uid: msg.uid,
      messageId: parsed.messageId || null,
      refs: [...new Set(refs)],
      from: parsed.from?.value?.[0]?.address?.toLowerCase() || null,
      subject: parsed.subject || '',
      date: parsed.date || null,
      text: (parsed.text || '').trim(),
      rawHeaders: raw.replace(/\r\n/g, '\n').split('\n\n')[0],
      headers: parsed.headers,
    };
  }

  async function fetchParsed(range, folder) {
    return inFolder(folder, async () => {
      const out = [];
      for await (const msg of imap.fetch(range, { uid: true, source: true, flags: true }, { uid: true })) {
        out.push({ ...(await parse(msg)), flags: msg.flags, folder });
      }
      return out;
    });
  }

  return {
    async connect() {
      await imap.connect();
      const folders = (await imap.list()).map((f) => f.path);
      if (!folders.includes(HUMAN_FOLDER)) await imap.mailboxCreate(HUMAN_FOLDER);
    },
    close: () => imap.logout(),

    /** Unread inbound mail, oldest first. */
    async unread(limit, folder = 'INBOX') {
      const uids = await inFolder(folder, () => imap.search({ seen: false }, { uid: true }));
      if (!uids || !uids.length) return [];
      return fetchParsed(uids.slice(0, limit).join(','), folder);
    },

    /** Messages in `folder` whose Message-ID is one of `ids`. */
    async byMessageIds(folder, ids) {
      if (!ids.length) return [];
      const uids = await inFolder(folder, () => imap.search({ or: ids.map((id) => ({ header: { 'message-id': id } })) }, { uid: true }));
      if (!uids || !uids.length) return [];
      return fetchParsed(uids.join(','), folder);
    },

    /** Messages in `folder` that reference any of `ids` (later messages in the same thread). */
    async referencing(folder, ids) {
      if (!ids.length) return [];
      const uids = await inFolder(folder, () => imap.search({ or: ids.map((id) => ({ header: { references: id } })) }, { uid: true }));
      return uids && uids.length ? uids : [];
    },

    /**
     * Up to `n` replies the team wrote by hand, spread over the newest `scan`
     * messages in Sent: the house style the agent copies. "By hand" means sent
     * from the webmail (its User-Agent), so scripted or agent mail never
     * teaches the agent its own tone.
     */
    async styleSamples(n = 12, scan = 300) {
      const all = await inFolder('Sent', () => imap.search({ all: true }, { uid: true }));
      if (!all || !all.length) return [];
      const recent = await fetchParsed(all.slice(-scan).join(','), 'Sent');
      const human = recent
        .filter((m) => !m.headers.get(AGENT_HEADER) && /roundcube/i.test(String(m.headers.get('user-agent') || '')))
        .map((m) => ownWords(m.text)).filter(Boolean);
      const step = Math.max(1, Math.floor(human.length / n));
      return human.filter((_, i) => i % step === 0).slice(-n);
    },

    /** Messages in `folder` that reply to `messageId` (our replies to it live in Sent). */
    async repliesTo(folder, messageId) {
      if (!messageId) return [];
      const uids = await inFolder(folder, () => imap.search({
        or: [{ header: { references: messageId } }, { header: { 'in-reply-to': messageId } }],
      }, { uid: true }));
      return uids && uids.length ? fetchParsed(uids.join(','), folder) : [];
    },

    /** Unread messages in `folder` that reply to `messageId` (a player's follow-ups), oldest first. */
    async followUps(folder, messageId) {
      if (!messageId) return [];
      const uids = await inFolder(folder, () => imap.search({
        seen: false, or: [{ header: { references: messageId } }, { header: { 'in-reply-to': messageId } }],
      }, { uid: true }));
      if (!uids || !uids.length) return [];
      return (await fetchParsed(uids.join(','), folder)).sort((a, b) => (a.date || 0) - (b.date || 0));
    },

    /** Done with `msg`: read (and answered). From the human folder it goes back to INBOX, unflagged. */
    async markHandled(msg, answered) {
      const folder = msg.folder || 'INBOX';
      await inFolder(folder, async () => {
        const uid = String(msg.uid);
        await imap.messageFlagsAdd(uid, answered ? ['\\Seen', '\\Answered'] : ['\\Seen'], { uid: true });
        if (folder === HUMAN_FOLDER) {
          await imap.messageFlagsRemove(uid, ['\\Flagged'], { uid: true });
          await imap.messageMove(uid, 'INBOX', { uid: true });
        }
      });
    },

    /** Hand `msg` to a person: unread, flagged, in the HUMAN folder. */
    async toHuman(msg) {
      const folder = msg.folder || 'INBOX';
      await inFolder(folder, async () => {
        const uid = String(msg.uid);
        await imap.messageFlagsAdd(uid, ['\\Flagged'], { uid: true });
        if (folder !== HUMAN_FOLDER) await imap.messageMove(uid, HUMAN_FOLDER, { uid: true });
      });
    },

    /**
     * Sends mail as the support address and saves a copy to Sent.
     * `inReplyTo` threads it under that message. `extraHeaders` carry the
     * agent's bookkeeping (request ids, approval links).
     */
    async send({ to, subject, text, inReplyTo = null, references = [], extraHeaders = {}, attachments }) {
      const messageId = `<wg-agent-${randomUUID()}@worldguessr.com>`;
      const message = {
        from: `${fromName} <${user}>`,
        to,
        subject,
        text,
        messageId,
        inReplyTo: inReplyTo || undefined,
        references: inReplyTo ? [...references, inReplyTo] : undefined,
        headers: { [AGENT_HEADER]: '1', ...extraHeaders },
        attachments,
      };
      const raw = await new Promise((resolve, reject) => {
        nodemailer.createTransport({ streamTransport: true, buffer: true }).sendMail(message, (err, info) => (err ? reject(err) : resolve(info.message)));
      });
      await smtp.sendMail({ envelope: { from: user, to: [to] }, raw });
      await inFolder('Sent', () => imap.append('Sent', raw, ['\\Seen']));
      return messageId;
    },
  };
}
