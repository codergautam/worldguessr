import User from '../models/User.js';

// Timestamps are server-owned. Web checks in every 30s and native every 10s.
// Ignore long gaps (suspended app or lost network) rather than crediting them.
const sessions = new Map();
const bySocket = new WeakMap();
const MAX_GAP = 45000;
const FLUSH_MS = 60000;

async function save(session) {
  const { accountId, since, pending, until } = session;
  if (!pending) return;
  session.pending = 0;
  try {
    // Overlapping sockets and delayed disconnects can only add time beyond
    // the last committed interval. All three values advance atomically.
    const remaining = { $subtract: [until, { $ifNull: ['$playTimeUntil', since] }] };
    await User.updateOne({ _id: accountId }, [{ $set: {
      playTimeSince: { $ifNull: ['$playTimeSince', since] },
      playTimeUntil: { $max: ['$playTimeUntil', until] },
      playTimeMs: { $add: [
        { $ifNull: ['$playTimeMs', 0] },
        { $min: [pending, { $max: [0, remaining] }] },
      ] },
    } }]);
  } catch (error) {
    session.pending += pending;
    console.error('Could not save visible play time:', error.message);
  }
}

// One writer per account. A later write advancing playTimeUntil first
// would make MongoDB discard the earlier interval as an overlap.
function flush(session) {
  if (session.writing) return session.writing;
  session.writing = save(session).then(() => {
    session.writing = null;
  });
  return session.writing;
}

function sample(session, visible, now) {
  const elapsed = now - session.last;
  if (session.last != null && elapsed > 0 && elapsed <= MAX_GAP) {
    session.pending += elapsed;
    session.until = new Date(now);
  }
  session.last = visible ? now : null;
}

export function recordVisibility(socket, accountId, visible, now = Date.now()) {
  if (!accountId || typeof visible !== 'boolean') return;
  const previous = bySocket.get(socket);
  if (previous && previous.accountId !== accountId) closePlayTime(socket, now);

  let session = sessions.get(accountId);
  if (!session) {
    if (!visible) return;
    session = { accountId, since: new Date(now), pending: 0, last: null };
    sessions.set(accountId, session);
  }
  // The server transfers a verified account to the new socket. Carry
  // pending time over and make the previous socket's delayed close inert.
  if (session.socket !== socket) {
    if (session.socket) bySocket.delete(session.socket);
    session.socket = socket;
    bySocket.set(socket, session);
  }
  sample(session, visible, now);
  if (session.pending >= FLUSH_MS) return flush(session);
}

export function closePlayTime(socket, now = Date.now()) {
  const session = bySocket.get(socket);
  if (!session) return;
  bySocket.delete(socket);
  session.socket = null;
  sample(session, false, now);
  const closing = finish(session).then(() => {
    // A second socket may already have attached and closed while we waited.
    // Only its final writer can release the account.
    if (!session.socket && session.closing === closing) sessions.delete(session.accountId);
  });
  session.closing = closing;
  return closing;
}

async function finish(session) {
  if (session.writing) await session.writing;
  if (!session.socket && session.pending) await flush(session);
}

// Normal restarts do not necessarily fire the WebSocket close callbacks.
export async function drainPlayTime(now = Date.now()) {
  await Promise.all(Array.from(sessions.values(), session =>
    session.socket ? closePlayTime(session.socket, now) : session.closing
  ));
}
