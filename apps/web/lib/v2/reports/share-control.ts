/**
 * S-13: the owner's expiry and revocation of a public share link (`/r/<slug>`), kept without a
 * schema change.
 *
 * The control is one small JSON object per link in the private `reports` bucket, under
 * `share-control/<sha256 of the slug>.json`. The slug itself is not in the object's name. A link
 * with no object has no expiry and is not revoked, which is how every link made before S-13 stays.
 *
 * Fails closed: a read that errors, or an object that is not a control this file wrote, answers
 * `unavailable`, and the link then shows the neutral fallback rather than the report.
 */
import { createHash } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { REPORTS_BUCKET } from './generate';

export interface ShareControl {
  /** When the link stops opening; null for no expiry. */
  expiresAt: string | null;
  /** When the owner revoked the link; null while it is not revoked. */
  revokedAt: string | null;
}

export type ShareControlRead =
  | { state: 'none' }
  | { state: 'set'; control: ShareControl }
  | { state: 'unavailable' };

const ControlSchema = z.strictObject({
  v: z.literal(1),
  expiresAt: z.iso.datetime().nullable(),
  revokedAt: z.iso.datetime().nullable(),
});

export const NO_CONTROL: ShareControl = { expiresAt: null, revokedAt: null };

export const shareControlPath = (slug: string): string =>
  `share-control/${createHash('sha256').update(slug, 'utf8').digest('hex')}.json`;

export interface ShareControlStore {
  read(slug: string): Promise<ShareControlRead>;
  write(slug: string, control: ShareControl): Promise<void>;
}

/**
 * Only Storage's answer for an object that does not exist is "no control". A missing bucket, a
 * permission error, or any other failure (even one that also carries a 404) fails closed.
 */
export const isMissingObject = (
  error: { message?: string; error?: string; statusCode?: string | number } | null,
): boolean => {
  if (!error) return false;
  const message = (error.message ?? '').trim();
  if (/bucket/i.test(message) || /bucket/i.test(error.error ?? '')) return false;
  return /^object not found$/i.test(message) || error.error === 'NoSuchKey';
};

export function supabaseShareControlStore(
  admin: SupabaseClient | (() => SupabaseClient),
): ShareControlStore {
  // The client is made on first use, so a caller that passes `supabaseAdmin` itself only opens it
  // once a read or write actually runs.
  const bucket = () => (typeof admin === 'function' ? admin() : admin).storage.from(REPORTS_BUCKET);
  return {
    async read(slug) {
      try {
        const { data, error } = await bucket().download(
          shareControlPath(slug),
          { cacheNonce: String(Date.now()) },
          { cache: 'no-store' },
        );
        if (error || !data)
          return isMissingObject(error) ? { state: 'none' } : { state: 'unavailable' };
        const parsed = ControlSchema.safeParse(JSON.parse(await data.text()));
        return parsed.success
          ? {
              state: 'set',
              control: { expiresAt: parsed.data.expiresAt, revokedAt: parsed.data.revokedAt },
            }
          : { state: 'unavailable' };
      } catch {
        return { state: 'unavailable' };
      }
    },
    async write(slug, control) {
      const body = JSON.stringify({ v: 1, ...control });
      const { error } = await bucket().upload(shareControlPath(slug), body, {
        upsert: true,
        contentType: 'application/json',
        cacheControl: '0',
      });
      if (error) throw new Error(`share control: write failed: ${error.message}`);
    },
  };
}

export type ShareState =
  | { open: true }
  | {
      open: false;
      reason: 'expired' | 'revoked' | 'unavailable';
      expired: boolean;
      revoked: boolean;
    };

/** Whether a link opens now, from its control and whether its row is hidden or taken down. */
export function shareStateOf(read: ShareControlRead, rowGone: boolean, now: Date): ShareState {
  if (read.state === 'unavailable')
    return { open: false, reason: 'unavailable', expired: false, revoked: false };
  const c = read.state === 'set' ? read.control : NO_CONTROL;
  const revoked = rowGone || c.revokedAt !== null;
  const expired = c.expiresAt !== null && Date.parse(c.expiresAt) <= now.getTime();
  if (revoked) return { open: false, reason: 'revoked', expired, revoked };
  if (expired) return { open: false, reason: 'expired', expired, revoked };
  return { open: true };
}

/** The expiry choices an owner can set, in days; `null` clears the expiry. */
export const EXPIRY_DAYS = [1, 7, 30, 90] as const;

export function expiryFrom(days: number | null, now: Date): string | null {
  if (days === null) return null;
  return new Date(now.getTime() + days * 24 * 60 * 60 * 1000).toISOString();
}
