import { checksPublicEnabled } from '@/lib/auth/flags';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { supabaseServer } from '@/lib/supabase/server';
import { readPlaces } from '@/lib/v2/account/line-place';
import { isId, notFound } from '@/lib/v2/account/route';
import { readSiteCheck } from '@/lib/v2/account/site-check';
import type { SiteCheckStatus } from '@/lib/v2/view/first-check';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Where a site's check is, which the site page asks for while one is under way (issue #582): the
 * check's own record, or `check: null` once none is. One database request, through the caller's
 * session, so row security decides the access and the read together. A 404 with V2_CHECKS_PUBLIC
 * unset, for a caller who is not signed in, and for a site that is not the caller's, does not exist
 * or was removed.
 *
 * Only after that, and only for a queued check, the line of big audits is read with the service role
 * for this check's own `place` in it (issue #588); the answer has none for a check in no line.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!checksPublicEnabled()) return notFound();
  const session = await supabaseServer();
  const {
    data: { user },
  } = await session.auth.getUser();
  if (!user) return notFound();
  const { id } = await params;
  if (!isId(id)) return notFound();
  const site = await readSiteCheck(session, id);
  if (site === null) return notFound();
  const { check } = site;
  const place =
    check?.status === 'queued'
      ? (await readPlaces(supabaseAdmin(), [check.id])).get(check.id)
      : undefined;
  const answer: SiteCheckStatus = {
    now: new Date().toISOString(),
    check,
    ...(place !== undefined && { place }),
  };
  return Response.json(answer, { headers: { 'cache-control': 'no-store' } });
}
