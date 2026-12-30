import { checksPublicEnabled } from '@/lib/auth/flags';
import { sessionUser } from '@/lib/supabase/session-user';
import { readAccount, siteOfCaller, withSitePackets } from '@/lib/v2/account/pages';
import { isId, notFound, paywall, refuse } from '@/lib/v2/account/route';
import { readEntitlement } from '@/lib/v2/account/viewer-read';
import { fixPageOf } from '@/lib/v2/fix-page';
import { sitePage } from '@/lib/v2/view/site';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * The text of the site page's "Copy all as one prompt" button (issue #683), as `{prompt}`: the
 * site page's own view of the same records, so the two hold the same packets in the same order.
 * `?page=` is the page of a site's fixes, read as the site page reads it with `?fixes=all`.
 *
 * Refused as GET /api/fixes/[id]/packet refuses: a 404 with V2_CHECKS_PUBLIC unset, 401
 * `auth_required` signed out, the same 404 for a malformed id, no such site, a removed one and one
 * the caller's seat does not cover, and 402 `packets` on a plan that does not open every packet,
 * before the service role reads anything. 404 `no_packet` where the site page shows no button: no
 * check has ended with a result, or no fix still to do on that page has a packet.
 */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!checksPublicEnabled()) return notFound();
  const { session, user } = await sessionUser();
  if (!user) return refuse(401, 'auth_required');
  const { id } = await params;
  if (!isId(id)) return notFound();
  const { data: member, error } = await session.rpc('is_member_for_site', { p_site: id });
  if (error) throw new Error(`is_member_for_site failed: ${error.message}`);
  if (member !== true) return notFound();
  const site = await siteOfCaller(session, user.id, id);
  if (site === null) return notFound();

  const now = new Date();
  const entitlement = await readEntitlement(session, site.accountId, now);
  if (entitlement === null) return notFound();
  if (entitlement.gates.packets !== 'all') return paywall('packets');

  // A page named twice is no page number, as in the site page's own query.
  const pages = new URL(req.url).searchParams.getAll('page');
  const fixPage = fixPageOf({ page: pages.length === 1 ? pages[0] : pages });
  const read = await readAccount(session, site.accountId, site.seatId, now, { page: fixPage });
  const d = await withSitePackets(read, id, fixPage);
  const view = sitePage(d, read.viewer, id, undefined, { allFixes: true, fixPage });
  const copyAll = view.kind === 'site' ? view.site.fixes.copyAll : null;
  if (copyAll === null) return refuse(404, 'no_packet');
  return Response.json({ prompt: copyAll.text });
}
