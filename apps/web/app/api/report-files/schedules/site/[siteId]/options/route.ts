import { checksPublicEnabled } from '@/lib/auth/flags';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { supabaseServer } from '@/lib/supabase/server';
import { isId, meantMethod, notFound, readBody, refuse, refuseTo } from '@/lib/v2/account/route';
import { saveOptions, useTemplate } from '@/lib/v2/agency/report-options';
import { CLIENT_REPORTS_PAGE } from '@/lib/v2/agency/schedules';
import { clientReportsGate, clientSiteOf } from '@/lib/v2/agency/schedules-caller';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Context = { params: Promise<{ siteId: string }> };

/** Save what a client's report shows: `{sections, introNote, coverPage, templateName?}` (S-531). */
export async function PUT(req: Request, ctx: Context) {
  if (!checksPublicEnabled()) return notFound();
  return act(req, ctx, 'PUT');
}

/** Use one of the account's templates for a client: `{templateId}` (S-531). */
export async function PATCH(req: Request, ctx: Context) {
  if (!checksPublicEnabled()) return notFound();
  return act(req, ctx, 'PATCH');
}

/** A form's PUT or PATCH, posted with `_method` (`meantMethod`). */
export async function POST(req: Request, ctx: Context) {
  if (!checksPublicEnabled()) return notFound();
  return act(req, ctx, null);
}

/**
 * For the seats that may schedule the site's reports, as its schedule and client routes are: one
 * that covers the site (`is_member_for_site`: any other site is a 404) and whose role `seat_may`
 * lets schedule reports (a developer is 403), both asked through the caller's own session before
 * the service-role client is made. Client reports are Agency's: any other plan is 402.
 */
async function act(req: Request, { params }: Context, method: 'PUT' | 'PATCH' | null) {
  const sb = await supabaseServer();
  const {
    data: { user },
  } = await sb.auth.getUser();
  if (!user) return refuse(401, 'auth_required');

  const { siteId } = await params;
  if (!isId(siteId)) return notFound();
  const { data: member, error: memberError } = await sb.rpc('is_member_for_site', {
    p_site: siteId,
  });
  if (memberError) throw new Error(`is_member_for_site failed: ${memberError.message}`);
  if (member !== true) return notFound();
  const site = await clientSiteOf(sb, siteId);
  if (site === null) return notFound();
  const { data: allowed, error: guardError } = await sb.rpc('seat_may', {
    p_account: site.accountId,
    p_action: 'schedule_report',
  });
  if (guardError) throw new Error(`seat_may failed: ${guardError.message}`);
  if (allowed !== true) return refuseTo(req, CLIENT_REPORTS_PAGE, 403, 'role_refused');

  const body = await readBody(req);
  const gated = await clientReportsGate(sb, site.accountId, body?.kind ?? 'json', new Date());
  if (gated) return gated;

  const meant = body === null ? null : meantMethod(req, body);
  const verb = method ?? meant?.method;
  if (verb !== 'PUT' && verb !== 'PATCH') return refuse(405, 'method_not_allowed');
  const input = body && meant ? { kind: body.kind, fields: meant.fields } : null;
  const admin = supabaseAdmin();
  return verb === 'PUT' ? saveOptions(admin, site, input) : useTemplate(admin, site, input);
}
