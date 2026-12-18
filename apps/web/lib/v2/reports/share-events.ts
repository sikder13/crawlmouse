/**
 * S-13 share events, sent from the server: `share_viewed` when a share link is opened by someone
 * who is not the owner, and `share_signup {ref, kind}` at the first confirmed login of an account
 * that arrived from a share link.
 *
 * No property and no distinct id names a slug, token, report id or check id.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { captureServerEvent, visitorDistinctId } from '../../analytics-server';

export const SHARE_REF_COOKIE = 'cm_share_ref';
/** 30 days: long enough for a viewer to come back and sign up. */
export const SHARE_REF_SECONDS = 30 * 24 * 60 * 60;

const REF = /^[a-z0-9_-]{1,32}$/;
const KINDS = ['public_link', 'share_link'] as const;
export type ShareKind = (typeof KINDS)[number];

export interface ShareRef {
  ref: string;
  kind: ShareKind;
}

/** `<ref>.<kind>`; the ref is `none` when the link carried no `?ref=`. */
export function encodeShareRef({ ref, kind }: ShareRef): string {
  return `${ref}.${kind}`;
}

export function decodeShareRef(value: string | undefined | null): ShareRef | null {
  const [ref, kind, ...rest] = (value ?? '').split('.');
  if (rest.length || !ref || !kind) return null;
  if (!(KINDS as readonly string[]).includes(kind)) return null;
  if (ref !== 'none' && !REF.test(ref)) return null;
  return { ref, kind: kind as ShareKind };
}

/**
 * The named cookie's value, or null. A value that is not valid percent-encoding answers null rather
 * than throwing: the sign-in route reads this, and a bad referral cookie must not fail a sign-in.
 */
export function cookieIn(header: string | null, name: string): string | null {
  for (const part of (header ?? '').split(';')) {
    const [key, ...value] = part.trim().split('=');
    if (key !== name) continue;
    try {
      return decodeURIComponent(value.join('='));
    } catch {
      return null;
    }
  }
  return null;
}

/** The sanitized `?ref=` of a share address, or `none`. */
export function refOf(search: string | null | undefined): string {
  const raw = new URLSearchParams(search ?? '').get('ref');
  if (!raw) return 'none';
  const clean = raw.toLowerCase().replace(/[^a-z0-9_-]/g, '');
  // The pattern already bounds the code to 32 characters, so nothing is cut here.
  return clean.length <= 32 && clean !== 'none' ? clean : 'none';
}

export interface ShareViewedProps {
  kind: ShareKind;
  expired: boolean;
  revoked: boolean;
  viewer_signed_in: boolean;
}

export async function sendShareViewed(
  cookieHeader: string | null,
  accountId: string | null,
  props: ShareViewedProps,
): Promise<void> {
  await captureServerEvent(cookieHeader, {
    event: 'share_viewed',
    distinctId: visitorDistinctId(cookieHeader, null, 'visitor:share'),
    accountId,
    properties: { ...props },
  });
}

export async function sendShareSignup(
  cookieHeader: string | null,
  userId: string,
  accountId: string,
  share: ShareRef,
): Promise<void> {
  await captureServerEvent(cookieHeader, {
    event: 'share_signup',
    distinctId: userId,
    accountId,
    properties: { ref: share.ref, kind: share.kind },
  });
}

/**
 * S-13: the new account's id, so `share_signup` names the account internal is derived from (CC-38 D3).
 * The person's default account, read with the service role; null when it cannot be read.
 */
export async function defaultAccountOf(
  admin: SupabaseClient,
  userId: string,
): Promise<string | null> {
  const u = await admin.from('users').select('default_account_id').eq('id', userId).maybeSingle();
  if (u.error) return null;
  return (u.data as { default_account_id: string | null } | null)?.default_account_id ?? null;
}

/**
 * Whether the signed-in viewer is on the report's account: the owner, or a seat of it. A read that
 * fails answers true, so an owner is never counted as a viewer by mistake (and a stranger's view is
 * at worst not counted).
 */
export async function viewerIsOwner(
  session: SupabaseClient,
  admin: SupabaseClient,
  accountId: string | null,
): Promise<{ signedIn: boolean; owner: boolean }> {
  let userId: string | null = null;
  try {
    const { data } = await session.auth.getUser();
    userId = data.user?.id ?? null;
  } catch {
    return { signedIn: false, owner: false };
  }
  if (!userId) return { signedIn: false, owner: false };
  if (!accountId) return { signedIn: true, owner: false };
  const { data, error } = await admin
    .from('seats')
    .select('id')
    .eq('account_id', accountId)
    .eq('user_id', userId)
    .eq('status', 'active')
    .limit(1);
  if (error) return { signedIn: true, owner: true };
  return { signedIn: true, owner: (data ?? []).length > 0 };
}
