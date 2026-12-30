/**
 * How an outgoing webhook is signed (issue #659). docs/ops/outgoing-webhooks.md tells a receiver how to
 * check it.
 *
 * - `X-Crawlmouse-Timestamp`: when this attempt was signed, in Unix seconds.
 * - `X-Crawlmouse-Signature`: `v1=` and the HMAC-SHA256, in lower-case hex, of the timestamp, a period
 *   and the body's exact bytes, keyed by the destination's whole signing secret.
 * - `X-Crawlmouse-Delivery`: the delivery's id, the same on each retry of one message.
 */
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

export const SIGNATURE_HEADER = 'X-Crawlmouse-Signature';
export const TIMESTAMP_HEADER = 'X-Crawlmouse-Timestamp';
export const DELIVERY_HEADER = 'X-Crawlmouse-Delivery';

/** How far a receiver lets the timestamp be from its own clock. */
export const TOLERANCE_S = 300;

/** A new destination's signing secret: 256 random bits. */
export const newSigningSecret = (): string => `cmwh_${randomBytes(32).toString('base64url')}`;

const mac = (secret: string, timestamp: string, body: Uint8Array): Buffer =>
  createHmac('sha256', secret).update(`${timestamp}.`).update(body).digest();

/** The three headers of one attempt. */
export function signedHeaders(
  secret: string,
  body: Uint8Array,
  deliveryId: string,
  now: Date,
): Record<string, string> {
  const timestamp = String(Math.floor(now.getTime() / 1000));
  return {
    [TIMESTAMP_HEADER]: timestamp,
    [SIGNATURE_HEADER]: `v1=${mac(secret, timestamp, body).toString('hex')}`,
    [DELIVERY_HEADER]: deliveryId,
  };
}

/** A receiver's check, over the header values and the body as it arrived. */
export function verifyWebhook(
  secret: string,
  got: { timestamp: string; signature: string; body: Uint8Array },
  now: Date,
): boolean {
  if (!/^\d{1,12}$/.test(got.timestamp)) return false;
  if (Math.abs(now.getTime() / 1000 - Number(got.timestamp)) > TOLERANCE_S) return false;
  const hex = /^v1=([0-9a-f]{64})$/.exec(got.signature)?.[1];
  if (hex === undefined) return false;
  return timingSafeEqual(Buffer.from(hex, 'hex'), mac(secret, got.timestamp, got.body));
}
