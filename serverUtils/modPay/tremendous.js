// Tremendous rewards API: one email reward per order.
// Docs: https://developers.tremendous.com/reference/create-order
//
// Every order carries external_id. Tremendous returns the EXISTING order for a
// repeated external_id with the same payload, so retrying an unclear result
// with the same id, amount and email can never pay twice.

import { payMode } from './config.js';

const TIMEOUT_MS = 20000;
// Order statuses where no reward will go out: a retry needs a new external_id.
const DEAD_ORDER = new Set(['FAILED', 'CANCELED']);

/** Only live payouts can call the rewards API. */
export function tremendousConfig(env = process.env) {
  const apiKey = String(env.TREMENDOUS_API_KEY || '').trim();
  if (payMode(env) !== 'live') return null;
  return {
    apiKey,
    baseUrl: 'https://api.tremendous.com/api/v2',
  };
}

/**
 * Send one reward.
 * @returns {{ kind: 'sent', orderId: string, status: string }
 *         | { kind: 'failed', error: string }    no order exists; retry with a new external id
 *         | { kind: 'unknown', error: string }}  order may exist; retry ONLY with the same external id
 */
export async function sendReward({ externalId, cents, email, name, campaignId }, cfg, fetchImpl = fetch) {
  if (!Number.isInteger(cents) || cents <= 0) return { kind: 'failed', error: 'Invalid amount' };
  if (!campaignId) return { kind: 'failed', error: 'Set the Tremendous campaign in mod pay settings first' };
  const body = {
    external_id: externalId,
    payment: { funding_source_id: 'BALANCE' },
    reward: {
      campaign_id: campaignId,
      value: { denomination: cents / 100, currency_code: 'USD' },
      delivery: { method: 'EMAIL' },
      recipient: { name: name || email, email },
    },
  };

  let res;
  let json = null;
  try {
    res = await fetchImpl(`${cfg.baseUrl}/orders`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${cfg.apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (e) {
    return { kind: 'unknown', error: `No response from Tremendous (${e?.name === 'TimeoutError' ? 'timeout' : 'network error'})` };
  }
  try { json = await res.json(); } catch { json = null; }
  const message = json?.errors?.message || json?.error?.message || `HTTP ${res.status}`;

  // 200 = created, 201 = this external_id already existed with the same payload.
  if (res.status === 200 || res.status === 201) {
    const order = json?.order;
    if (!order?.id) return { kind: 'unknown', error: 'Tremendous answered without an order id' };
    // orderSeen: Tremendous showed us THE order for this id, and it is dead.
    if (DEAD_ORDER.has(order.status)) return { kind: 'failed', error: `Order ${order.id} is ${order.status}`, orderSeen: true };
    return { kind: 'sent', orderId: order.id, status: order.status || 'UNKNOWN' };
  }
  // Clear refusals of THIS request. On a first attempt nothing was created. On
  // a retry of an unclear attempt the caller must not trust this: Tremendous
  // may refuse (bad key, low balance) before it looks up the existing order.
  if ([400, 401, 402, 403, 404, 422].includes(res.status)) return { kind: 'failed', error: message };
  // 202 still processing, 409 id reused with other data, 429 rate limit, 5xx: the order may exist.
  return { kind: 'unknown', error: message };
}

/** Look up an order by ID or external ID. Only a structured 404 indicates a missing order. */
export async function getOrderStatus(orderId, cfg, fetchImpl = fetch) {
  try {
    const res = await fetchImpl(`${cfg.baseUrl}/orders/${encodeURIComponent(orderId)}`, {
      headers: { Authorization: `Bearer ${cfg.apiKey}` },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const json = await res.json().catch(() => null);
    if (res.status === 404 && json?.errors?.message && !json.order) return { missing: true, error: json.errors.message };
    if (res.status !== 200 || !json?.order?.status) return { error: json?.errors?.message || `HTTP ${res.status}` };
    if (!json.order.id || (json.order.id !== orderId && json.order.external_id !== orderId)) {
      return { error: 'Tremendous did not return the requested order.' };
    }
    return { status: json.order.status, dead: DEAD_ORDER.has(json.order.status) };
  } catch (e) {
    return { error: `No response from Tremendous (${e?.name === 'TimeoutError' ? 'timeout' : 'network error'})` };
  }
}
