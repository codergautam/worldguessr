import { createHmac, randomBytes, timingSafeEqual } from 'crypto';

// Authenticator app codes (RFC 6238): 6 digits, SHA-1, 30 seconds. Those are
// the only settings every app supports.
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const STEP_MS = 30 * 1000;

// 32 random base32 characters = 160 bits
export const newTotpSecret = () => Array.from(randomBytes(32), b => ALPHABET[b & 31]).join('');

function decode(secret) {
  const bits = [...secret].map(c => ALPHABET.indexOf(c).toString(2).padStart(5, '0')).join('');
  return Buffer.from(bits.match(/.{8}/g).map(b => parseInt(b, 2)));
}

export function totpCode(secret, step) {
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(step));
  const mac = createHmac('sha1', decode(secret)).update(msg).digest();
  return String((mac.readUInt32BE(mac.at(-1) & 15) & 0x7fffffff) % 1e6).padStart(6, '0');
}

/** The 30-second step this code belongs to, or null. Allows a clock one step off either way. */
export function matchTotp(secret, code, now = Date.now()) {
  if (typeof code !== 'string' || !/^\d{6}$/.test(code)) return null;
  const step = Math.floor(now / STEP_MS);
  return [step, step - 1, step + 1].find(s => timingSafeEqual(Buffer.from(totpCode(secret, s)), Buffer.from(code))) ?? null;
}
