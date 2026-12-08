import addressparser from 'nodemailer/lib/addressparser/index.js';

/**
 * Proves who sent a support email, from its raw header block.
 *
 * The From line alone proves nothing: it can be forged, and gmail.com and
 * outlook.com publish DMARC p=none, so forged mail is still delivered. What
 * cannot be forged is the sender's DKIM signature. Our mail host (Purelymail)
 * checks it on arrival and PREPENDS its verdict as an Authentication-Results
 * header. Headers a sender writes can only sit below the ones added on
 * arrival, so the verdict we trust is the TOPMOST Authentication-Results, only
 * when its authserv-id is our mail host and it sits above every Received line.
 *
 * Verified when that verdict says:
 *   - dmarc=pass with header.from equal to the whole From address (Purelymail
 *     always writes the whole address; a domain alone is not accepted, so an
 *     attacker's own signed gmail.com mail cannot stand in for another
 *     gmail.com user), or
 *   - dmarc=none (no DMARC record, common for schools) with dkim=pass from a
 *     signing domain aligned to the From domain (that domain or a parent).
 *     A generic signing domain (e.g. Google's gappssmtp.com) is not aligned.
 * SPF alone is never enough: shared senders (big mail providers) pass SPF for
 * many domains.
 *
 * The From line is parsed as RFC 5322 (quoted names, comments, encoded words)
 * and must hold exactly one plain mailbox whose display name has no address
 * in it, so `"<victim@x>" <attacker@x>` and its variants are refused.
 */
const MAIL_AUTHSERV_ID = 'purelymail.com';

/** Header block (everything before the first blank line) -> [[name, value]] in order, unfolded. */
function parseHeaders(raw) {
  const block = String(raw).replace(/\r\n/g, '\n').split('\n\n')[0];
  const out = [];
  for (const line of block.split('\n')) {
    if (/^[ \t]/.test(line) && out.length) out[out.length - 1][1] += ` ${line.trim()}`;
    else {
      const i = line.indexOf(':');
      if (i > 0) out.push([line.slice(0, i).trim().toLowerCase(), line.slice(i + 1).trim()]);
    }
  }
  return out;
}

/** The single mailbox in a From value, or null if it is not exactly one unambiguous mailbox. */
function fromAddress(value) {
  const list = addressparser(value);
  if (list.length !== 1 || list[0].group || !list[0].address) return null;
  if (/[@<>]/.test(list[0].name || '')) return null;
  const address = list[0].address.toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address) ? address : null;
}

function aligned(signingDomain, fromDomain) {
  const d = signingDomain.toLowerCase().replace(/^@/, '');
  return d === fromDomain || fromDomain.endsWith(`.${d}`);
}

/** The verdict's method clauses, with RFC 8601 comments and quoted strings removed first. */
function verdictClauses(verdict) {
  let v = verdict.replace(/"(?:[^"\\]|\\.)*"/g, '""');
  for (let prev = null; prev !== v;) { prev = v; v = v.replace(/\([^()]*\)/g, ''); }
  const parts = v.split(';').map((c) => c.trim().toLowerCase());
  return { servId: parts[0], clauses: parts.slice(1).filter(Boolean) };
}

/** Resolves { email, verified, reason }. `email` is the From address whether or not it is verified. */
export function verifySender(rawHeaders) {
  if (typeof rawHeaders !== 'string' || !rawHeaders.trim()) return { email: null, verified: false, reason: 'noHeaders' };
  const headers = parseHeaders(rawHeaders);
  const froms = headers.filter(([n]) => n === 'from');
  // More than one From is a known trick to make two readers see two senders.
  if (froms.length !== 1) return { email: null, verified: false, reason: 'fromCount' };
  const email = fromAddress(froms[0][1]);
  if (!email) return { email: null, verified: false, reason: 'badFrom' };
  const fromDomain = email.split('@')[1];

  const topIndex = headers.findIndex(([n]) => n === 'authentication-results');
  if (topIndex < 0) return { email, verified: false, reason: 'noAuthResults' };
  // Our host writes its verdict above the Received line it adds on arrival. A
  // verdict below the first Received header was written upstream, possibly by
  // the sender, so it is never trusted (even if our host ever skipped one).
  const firstReceived = headers.findIndex(([n]) => n === 'received');
  if (firstReceived >= 0 && firstReceived < topIndex) return { email, verified: false, reason: 'authResultsBelowReceived' };

  const { servId, clauses } = verdictClauses(headers[topIndex][1]);
  if (servId !== MAIL_AUTHSERV_ID) return { email, verified: false, reason: 'foreignAuthResults' };
  const dmarcs = clauses.filter((c) => c.startsWith('dmarc='));
  if (dmarcs.length !== 1) return { email, verified: false, reason: 'dmarcMissingOrRepeated' };
  const dmarc = dmarcs[0];

  if (dmarc.startsWith('dmarc=pass')) {
    const hf = (dmarc.match(/header\.from=([^\s;]+)/) || [])[1];
    return hf === email
      ? { email, verified: true, reason: 'dmarc' }
      : { email, verified: false, reason: 'dmarcOtherAddress' };
  }
  if (!dmarc.startsWith('dmarc=none')) return { email, verified: false, reason: 'dmarcNotPass' };

  // One clause can list several signing domains ("header.i=a header.i=b").
  for (const c of clauses.filter((x) => x.startsWith('dkim=pass'))) {
    const domains = [...c.matchAll(/header\.[di]=([^\s;]+)/g)].map((m) => m[1].split('@').pop());
    if (domains.some((d) => aligned(d, fromDomain))) return { email, verified: true, reason: 'dkim' };
  }
  return { email, verified: false, reason: 'notAligned' };
}
