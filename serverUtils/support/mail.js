import nodemailer from 'nodemailer';

/**
 * Mail sent by the support API itself (email-change codes, data exports),
 * through the same SMTP settings as the login codes (serverUtils/sendLoginCode.js):
 * SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, EMAIL_FROM.
 *
 * The API mails these straight to the player: an email-change code goes only
 * to the new address (so it proves the player reads that inbox), and an export
 * goes only to the account's own address (so the agent never holds the data).
 * Outside production with no SMTP set, nothing is sent and the call reports
 * { ok: true, dev: true }; the content is never printed.
 */
let transport = null;
function smtp() {
  if (!transport) {
    const port = Number(process.env.SMTP_PORT || 587);
    transport = nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port,
      secure: port === 465,
      auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
      connectionTimeout: 10000,
      greetingTimeout: 10000,
      socketTimeout: 30000,
    });
  }
  return transport;
}

export async function sendSupportMail({ to, subject, text, attachments }) {
  const from = process.env.EMAIL_FROM;
  if (!from || !process.env.SMTP_HOST) {
    if (process.env.NODE_ENV === 'production') {
      console.error('[support mail] EMAIL_FROM / SMTP_* are not set');
      return { ok: false, error: 'notConfigured' };
    }
    console.log('[support mail] DEV: SMTP not set, mail to %s not sent (%d attachment(s))', to, attachments?.length || 0);
    return { ok: true, dev: true };
  }
  try {
    const info = await smtp().sendMail({
      from,
      to,
      replyTo: 'support@worldguessr.com',
      subject,
      text,
      attachments,
      headers: { 'Auto-Submitted': 'auto-generated' },
    });
    return { ok: true, id: info?.messageId };
  } catch (e) {
    console.error('[support mail] send failed:', e?.code, e?.message);
    return { ok: false, error: 'sendFailed' };
  }
}
