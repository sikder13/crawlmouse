import { checksPublicEnabled } from '@/lib/auth/flags';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { supabaseServer } from '@/lib/supabase/server';
import {
  isFormRequest,
  isId,
  meantMethod,
  notFound,
  readBody,
  refuse,
  respond,
} from '@/lib/v2/account/route';
import { readSite } from '@/lib/v2/account/sites';
import { readEntitlement } from '@/lib/v2/account/viewer';
import {
  readClientRoute,
  readRouteChange,
  saveClientRoute,
  storableAddress,
  storableSlack,
  systemResolver,
  type SaveRefusal,
} from '@/lib/v2/agency/client-routes';
import { agencyTodayOn } from '@/lib/v2/screen-flags';
import { agencyToday } from '@/lib/v2/sprint-flags';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Context = { params: Promise<{ id: string }> };

const PAGE = '/settings/integrations';
/** The status of a save that was refused; 400 for one not named here. */
const STATUS: Partial<Record<SaveRefusal, number>> = {
  address_unavailable: 503,
  agency_required: 403,
};

/**
 * Where one client site's alerts go (issue #647), for the owner or an account manager of the Agency
 * account the site belongs to. A 404 while V2_AGENCY_TODAY is off or does not name the caller, and
 * for a site outside the caller's seat. The site, the role and the tier are read through the caller's
 * session before a body is read or the service-role client is made.
 *
 * The answer holds the contacts, the switch, and of each webhook its last four characters or its
 * host: never the address. A form goes back to Integrations, a refused one to the client's open form.
 */
async function handle(req: Request, { params }: Context, method: 'GET' | 'PUT' | null) {
  const sb = await supabaseServer();
  const {
    data: { user },
  } = await sb.auth.getUser();
  if (!user) return refuse(401, 'auth_required');
  if (!agencyTodayOn(user.id)) return notFound();

  const { id } = await params;
  if (!isId(id)) return notFound();
  const { data: member, error: memberError } = await sb.rpc('is_member_for_site', { p_site: id });
  if (memberError) throw new Error(`is_member_for_site failed: ${memberError.message}`);
  if (member !== true) return notFound();
  const site = await readSite(sb, id);
  if (site === null || site.removed_at !== null) return notFound();

  const form = isFormRequest(req);
  const no = (status: number, code: string): Response =>
    form
      ? respond('form', `${PAGE}?client=${id}&error=${encodeURIComponent(code)}#client-route`)
      : refuse(status, code);

  const { data: allowed, error: roleError } = await sb.rpc('seat_may', {
    p_account: site.account_id,
    p_action: 'edit_account_alerts',
  });
  if (roleError) throw new Error(`seat_may failed: ${roleError.message}`);
  if (allowed !== true) return no(403, 'role_refused');
  const entitlement = await readEntitlement(sb, site.account_id, new Date());
  if (entitlement === null) return notFound();
  if (entitlement.tier !== 'agency') return no(403, 'agency_required');

  if (method !== 'GET') {
    const body = await readBody(req);
    if (body === null) return no(400, 'invalid');
    const meant = meantMethod(req, body);
    if ((method ?? meant.method) !== 'PUT') return no(405, 'method_not_allowed');
    const change = readRouteChange({ kind: body.kind, fields: meant.fields });
    if (change === null) return no(400, 'invalid');
    const slack = change.slackWebhookUrl
      ? await storableSlack(change.slackWebhookUrl, systemResolver)
      : null;
    if (change.slackWebhookUrl && slack === null) return no(400, 'slack_address_refused');
    const webhook = change.webhookUrl
      ? await storableAddress(change.webhookUrl, systemResolver)
      : null;
    if (change.webhookUrl && webhook === null) return no(400, 'webhook_address_refused');

    const clients = { session: sb, admin: supabaseAdmin() };
    const saved = await saveClientRoute(clients, site.account_id, id, change, { slack, webhook });
    if (!saved.ok) return no(STATUS[saved.code] ?? 400, saved.code);
    if (form) return respond('form', `${PAGE}?saved=1`);
  }
  return Response.json(await readClientRoute(sb, site.account_id, { id, host: site.host }), {
    headers: { 'cache-control': 'private, no-store' },
  });
}

export async function GET(req: Request, ctx: Context) {
  if (!checksPublicEnabled()) return notFound();
  if (agencyToday() === 'off') return notFound();
  return handle(req, ctx, 'GET');
}

export async function PUT(req: Request, ctx: Context) {
  if (!checksPublicEnabled()) return notFound();
  if (agencyToday() === 'off') return notFound();
  return handle(req, ctx, 'PUT');
}

/** A form's PUT, posted with `_method` (`meantMethod`). */
export async function POST(req: Request, ctx: Context) {
  if (!checksPublicEnabled()) return notFound();
  if (agencyToday() === 'off') return notFound();
  return handle(req, ctx, null);
}
