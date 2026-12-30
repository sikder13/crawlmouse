import { z } from 'zod';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { supabaseServer } from '@/lib/supabase/server';
import { isId, notFound, refuse } from '@/lib/v2/account/route';
import { readSite } from '@/lib/v2/account/sites';
import { readEntitlement } from '@/lib/v2/account/viewer-read';
import {
  INCIDENT_ACTIONS,
  NOTE_MAX,
  changeIncident,
  incidentSiteId,
} from '@/lib/v2/monitor/incident-state';
import {
  incidentSwitch,
  incidentSwitches,
  incidentsOnFor,
  incidentsOpenTo,
} from '@/lib/v2/monitor/incident-state-switch';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** The body's cap: the longest note, every character JSON-escaped as a pair (12 bytes), and the keys. */
const BODY_MAX = 8 * 1024;

/** What Postgres text cannot hold: NUL, and half of a surrogate pair. */
const UNSTORABLE = /[\0\p{Cs}]/u;

const Body = z.strictObject({
  action: z.enum(INCIDENT_ACTIONS),
  note: z
    .string()
    .min(1)
    .refine((s) => [...s].length <= NOTE_MAX && !UNSTORABLE.test(s))
    .optional(),
});

/** The body as JSON, or undefined when it is too large, not UTF-8 or not JSON. */
async function readJson(req: Request): Promise<unknown> {
  if (!req.body) return undefined;
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > BODY_MAX) {
      await reader.cancel();
      return undefined;
    }
    chunks.push(value);
  }
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)));
  } catch {
    return undefined;
  }
}

/**
 * "I'm on it" (`acknowledge`) and "This is intended" (`accept`) on a stored incident (issue #663).
 * `{ action, note? }` as JSON, and nothing else. It is the only thing that changes an incident for a
 * person: the emails link to the page, and the page posts here once they confirm.
 *
 * A 404 while either switch is off (`incident-state-switch.ts`), and one answer for an incident that
 * does not exist, is another account's or is outside the seat's sites; that comes before the role is
 * asked, so a refusal never says an incident exists. Then: the owner or an account manager
 * (`seat_may('edit_account_alerts')`; 403 `role_refused`), on Pro or Agency, an active trial included
 * (402 `upgrade_required`). A repeat answers 200 with `changed: false`; an incident closed some other
 * way answers 409 `incident_closed`. Neither writes. Nothing is sent.
 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const switches = incidentSwitches(process.env);
  if (incidentSwitch(switches) === 'off') return notFound();
  const sb = await supabaseServer();
  const {
    data: { user },
  } = await sb.auth.getUser();
  if (!user) return refuse(401, 'auth_required');
  if (!incidentsOpenTo(switches, user.id)) return notFound();

  // Whose incident it is, through the caller's own session.
  const { id } = await params;
  if (!isId(id)) return notFound();
  const siteId = await incidentSiteId(sb, id);
  if (siteId === null) return notFound();
  const { data: member, error: memberError } = await sb.rpc('is_member_for_site', {
    p_site: siteId,
  });
  if (memberError) throw new Error(`is_member_for_site failed: ${memberError.message}`);
  if (member !== true) return notFound();
  const site = await readSite(sb, siteId);
  if (site === null || site.removed_at !== null) return notFound();
  const accountId = site.account_id;
  const admin = supabaseAdmin();
  if (!(await incidentsOnFor(switches, admin, { accountId, userId: user.id }))) return notFound();

  const { data: allowed, error: roleError } = await sb.rpc('seat_may', {
    p_account: accountId,
    p_action: 'edit_account_alerts',
  });
  if (roleError) throw new Error(`seat_may failed: ${roleError.message}`);
  if (allowed !== true) return refuse(403, 'role_refused');
  const entitlement = await readEntitlement(sb, accountId, new Date());
  if (entitlement === null) return notFound();
  if (entitlement.tier === 'free') return refuse(402, 'upgrade_required');

  const body = Body.safeParse(await readJson(req));
  if (!body.success) return refuse(400, 'invalid');

  const outcome = await changeIncident(admin, switches, {
    id,
    siteId,
    accountId,
    userId: user.id,
    action: body.data.action,
    note: body.data.note ?? null,
    now: new Date(),
  });
  if (outcome.kind === 'not_found') return notFound();
  const { acknowledged_at, accepted_at, closed_at, close_reason } = outcome.incident;
  const incident = { id, acknowledged_at, accepted_at, closed_at, close_reason };
  if (outcome.kind === 'closed') return refuse(409, 'incident_closed', { incident });
  return Response.json({ changed: outcome.changed, incident });
}
