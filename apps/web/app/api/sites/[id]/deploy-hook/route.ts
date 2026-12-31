import { checksPublicEnabled } from '@/lib/auth/flags';
import { siteOrigin } from '@/lib/site-url';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { supabaseServer } from '@/lib/supabase/server';
import { isId, notFound, paywall, readBody, refuse } from '@/lib/v2/account/route';
import {
  createSiteHook,
  HookInputSchema,
  revokeSiteHook,
  siteHook,
  siteHookPath,
  type SiteHookView,
} from '@/lib/v2/account/site-deploy-hook';
import { readSite } from '@/lib/v2/account/sites';
import { readEntitlement } from '@/lib/v2/account/viewer';
import { onForUser, webhooksAndDeployHooks } from '@/lib/v2/sprint-flags';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Context = { params: Promise<{ id: string }> };
type Verb = 'GET' | 'POST' | 'PUT' | 'DELETE';

const answer = (body: { hook: SiteHookView | null; address?: string }, status = 200): Response =>
  Response.json(body, { status, headers: { 'cache-control': 'private, no-store' } });

/**
 * One site's deploy hook (issue #763), behind V2_WEBHOOKS_AND_DEPLOY_HOOKS, for the owner or an account
 * manager whose seat covers the site. In order: 404 with the switch off, or in preview for a user id it
 * does not list; 401 with no session; the one 404 for a malformed id, another account's site, one
 * outside the seat and a removed one; 403 `role_refused`; 409 `staging_site`, whose hook is signed
 * (`/api/hooks/deploy/[hook]`); and to create or rotate, 402 on a plan without deploy hooks. Reading and
 * deleting stay open after a downgrade, so a hook can still be ended. The site, the role and the plan
 * are read through the caller's session before a body is read or the service-role client is made.
 *
 * `address` is in the answer that created or rotated the hook, and in no other.
 */
async function handle(req: Request, { params }: Context, verb: Verb): Promise<Response> {
  const state = webhooksAndDeployHooks();
  const sb = await supabaseServer();
  const {
    data: { user },
  } = await sb.auth.getUser();
  if (!user) return state === 'on' ? refuse(401, 'auth_required') : notFound();
  if (!onForUser(state, user.id)) return notFound();

  const { id } = await params;
  if (!isId(id)) return notFound();
  const { data: member, error: memberError } = await sb.rpc('is_member_for_site', { p_site: id });
  if (memberError) throw new Error(`is_member_for_site failed: ${memberError.message}`);
  if (member !== true) return notFound();
  const site = await readSite(sb, id);
  if (site === null || site.removed_at !== null) return notFound();
  const { data: allowed, error: roleError } = await sb.rpc('seat_may', {
    p_account: site.account_id,
    p_action: 'edit_site',
  });
  if (roleError) throw new Error(`seat_may failed: ${roleError.message}`);
  if (allowed !== true) return refuse(403, 'role_refused');
  if (site.staging_of_site_id !== null) return refuse(409, 'staging_site');

  const view = (label: string | null): SiteHookView => ({ siteId: id, host: site.host, label });
  const found = await siteHook(sb, id);
  if (verb === 'GET') return answer({ hook: found && view(found.label) });

  if (verb === 'DELETE') {
    if (found === null || !(await revokeSiteHook(supabaseAdmin(), found.id, new Date()))) {
      return notFound();
    }
    return answer({ hook: null });
  }

  const entitlement = await readEntitlement(sb, site.account_id, new Date());
  if (entitlement === null) return notFound();
  if (!entitlement.gates.stagingAndDeployHooks) return paywall('stagingAndDeployHooks');
  const body = await readBody(req);
  const input = HookInputSchema.safeParse(body?.kind === 'json' ? body.fields : null);
  if (!input.success) return refuse(400, 'invalid');

  const admin = supabaseAdmin();
  if (verb === 'PUT') {
    if (found === null) return notFound();
    // The old hook ends first: the table holds one in force per site. Of two rotations at once, the
    // second finds it ended, and is told so rather than given an address already replaced.
    if (!(await revokeSiteHook(admin, found.id, new Date()))) return refuse(409, 'conflict');
  } else if (found !== null) {
    return refuse(409, 'hook_exists');
  }
  const label = input.data.label ?? found?.label ?? null;
  const token = await createSiteHook(admin, id, { provider: found?.provider ?? 'generic', label });
  if (token === null) return refuse(409, 'hook_exists');
  return answer(
    { hook: view(label), address: `${siteOrigin()}${siteHookPath(id, token)}` },
    verb === 'POST' ? 201 : 200,
  );
}

/** The site's hook, its site and label alone; `hook` is null when it has none. */
export async function GET(req: Request, ctx: Context) {
  if (!checksPublicEnabled()) return notFound();
  if (webhooksAndDeployHooks() === 'off') return notFound();
  return handle(req, ctx, 'GET');
}

/** Creates the site's hook: 201 with its address, or 409 `hook_exists`. */
export async function POST(req: Request, ctx: Context) {
  if (!checksPublicEnabled()) return notFound();
  if (webhooksAndDeployHooks() === 'off') return notFound();
  return handle(req, ctx, 'POST');
}

/** Rotates it: the old address stops working, and the answer has the new one. 404 with none. */
export async function PUT(req: Request, ctx: Context) {
  if (!checksPublicEnabled()) return notFound();
  if (webhooksAndDeployHooks() === 'off') return notFound();
  return handle(req, ctx, 'PUT');
}

/** Deletes it: its address then answers as an unknown one does. */
export async function DELETE(req: Request, ctx: Context) {
  if (!checksPublicEnabled()) return notFound();
  if (webhooksAndDeployHooks() === 'off') return notFound();
  return handle(req, ctx, 'DELETE');
}
