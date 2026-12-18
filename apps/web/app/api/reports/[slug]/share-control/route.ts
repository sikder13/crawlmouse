import { NextResponse } from 'next/server';
import { z } from 'zod';
import { checksPublicEnabled } from '@/lib/auth/flags';
import { checkRateLimit } from '@/lib/rate-limit';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { supabaseServer } from '@/lib/supabase/server';
import { captureServerEvent } from '@/lib/analytics-server';
import { readEntitlement } from '@/lib/v2/account/viewer';
import {
  EXPIRY_DAYS,
  expiryFrom,
  NO_CONTROL,
  supabaseShareControlStore,
} from '@/lib/v2/reports/share-control';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const SLUG = /^[A-Za-z0-9_-]{1,64}$/;
const HOUR_MS = 60 * 60 * 1000;
const PER_USER_HOUR = 60;

const Body = z.strictObject({
  /** Days until the link expires; null clears the expiry; absent leaves it as it is. */
  expiresInDays: z
    .union([z.literal(1), z.literal(7), z.literal(30), z.literal(90), z.null()])
    .optional(),
  /** true revokes the link; false restores a link the owner revoked. */
  revoked: z.boolean().optional(),
  /** The owner copied the link: one `report_shared`. */
  copied: z.literal(true).optional(),
});

type Context = { params: Promise<{ slug: string }> };

const json = (body: object, status = 200) =>
  NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } });

/**
 * S-13: the owner of a public share link reads (GET) or sets (POST) its expiry and revocation, and
 * records a copy (`report_shared`).
 *
 * The caller is signed in (401 otherwise). The link's row is read with the service role only for its
 * site and account; then the caller's own session must be a member of the site
 * (`is_member_for_site`) and its seat must be allowed to publish (`seat_may(mint_report)`). Another
 * account's link, a missing link and a malformed slug are the same 404.
 */
async function authorize(slug: string) {
  if (!SLUG.test(slug)) return { error: json({ error: 'not_found' }, 404) };
  const sb = await supabaseServer();
  const {
    data: { user },
  } = await sb.auth.getUser();
  if (!user) return { error: json({ error: 'auth_required' }, 401) };
  const admin = supabaseAdmin();
  const found = await admin
    .from('public_reports')
    .select('slug, site_id, account_id, check_id')
    .eq('slug', slug)
    .maybeSingle();
  if (found.error) throw new Error(`public_reports read failed: ${found.error.message}`);
  const row = found.data as {
    slug: string;
    site_id: string | null;
    account_id: string | null;
    check_id: string | null;
  } | null;
  if (!row || !row.site_id || !row.account_id || !row.check_id)
    return { error: json({ error: 'not_found' }, 404) };
  const member = await sb.rpc('is_member_for_site', { p_site: row.site_id });
  if (member.error) throw new Error(`is_member_for_site failed: ${member.error.message}`);
  if (member.data !== true) return { error: json({ error: 'not_found' }, 404) };
  const may = await sb.rpc('seat_may', { p_account: row.account_id, p_action: 'mint_report' });
  if (may.error) throw new Error(`seat_may failed: ${may.error.message}`);
  if (may.data !== true) return { error: json({ error: 'role_refused' }, 403) };
  return { sb, admin, user, accountId: row.account_id };
}

/** Whether the control's expiry has passed: a link can be unrevoked and still closed by it. */
const expiredAt = (expiresAt: string | null, now: Date) =>
  expiresAt !== null && Date.parse(expiresAt) <= now.getTime();

/** A read: the Site page asks on every load, so a read does not spend the bound on changes. */
export async function GET(_req: Request, { params }: Context) {
  if (!checksPublicEnabled()) return new Response(null, { status: 404 });
  const { slug } = await params;
  const a = await authorize(slug);
  if ('error' in a) return a.error;
  const read = await supabaseShareControlStore(a.admin).read(slug);
  if (read.state === 'unavailable') return json({ error: 'unavailable' }, 503);
  const control = read.state === 'set' ? read.control : NO_CONTROL;
  return json({
    ...control,
    expired: expiredAt(control.expiresAt, new Date()),
    choices: EXPIRY_DAYS,
  });
}

export async function POST(req: Request, { params }: Context) {
  if (!checksPublicEnabled()) return new Response(null, { status: 404 });
  const { slug } = await params;
  const a = await authorize(slug);
  if ('error' in a) return a.error;
  // Changes only: PER_USER_HOUR per signed-in user.
  const limit = await checkRateLimit(`share-control:${a.user.id}`, PER_USER_HOUR, HOUR_MS);
  if (!limit.allowed) return json({ error: 'rate_limited' }, 429);
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return json({ error: 'invalid_request' }, 400);

  const store = supabaseShareControlStore(a.admin);
  const read = await store.read(slug);
  // Fails closed: a control that cannot be read is not overwritten blindly.
  if (read.state === 'unavailable') return json({ error: 'unavailable' }, 503);
  const current = read.state === 'set' ? read.control : NO_CONTROL;
  const now = new Date();
  const next = {
    expiresAt:
      parsed.data.expiresInDays === undefined
        ? current.expiresAt
        : expiryFrom(parsed.data.expiresInDays, now),
    revokedAt:
      parsed.data.revoked === undefined
        ? current.revokedAt
        : parsed.data.revoked
          ? (current.revokedAt ?? now.toISOString())
          : null,
  };
  if (parsed.data.expiresInDays !== undefined || parsed.data.revoked !== undefined) {
    try {
      await store.write(slug, next);
    } catch {
      return json({ error: 'unavailable' }, 503);
    }
  }

  if (parsed.data.copied) {
    const entitlement = await readEntitlement(a.sb, a.accountId, now).catch(() => null);
    await captureServerEvent(req.headers.get('cookie'), {
      event: 'report_shared',
      distinctId: a.user.id,
      accountId: a.accountId,
      properties: { kind: 'public_link', format: 'html', plan: entitlement?.tier ?? 'unknown' },
    });
  }
  return json({ ...next, expired: expiredAt(next.expiresAt, now) });
}
