import * as Sentry from '@sentry/nextjs';
import { checksPublicEnabled } from '@/lib/auth/flags';
import { supabaseServer } from '@/lib/supabase/server';
import { isId, notFound, refuse } from '@/lib/v2/account/route';
import { readSite } from '@/lib/v2/account/sites';
import { viewerFor } from '@/lib/v2/account/viewer';
import { manualLookDeps } from '@/lib/v2/monitor/functions';
import {
  MANUAL_LOOKS_PER_DAY,
  startManualLook,
  type ManualLook,
} from '@/lib/v2/monitor/manual-look';
import { monitoringUiOn } from '@/lib/v2/sprint-switch';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** How long a reported error may take to reach Sentry before the 500 is answered. */
const REPORT_FLUSH_MS = 2000;

type Why = Extract<ManualLook, { started: false }>['why'] | 'error';

/** Each refusal's status, and the sentence the reader is shown. */
const REFUSALS: Record<Why, { status: number; message: string }> = {
  crawl_paused: {
    status: 409,
    message: 'Checks are paused for maintenance, so nothing was started. Try again later.',
  },
  not_watched: {
    status: 409,
    message: 'Crawlmouse is not watching this site, so nothing was started.',
  },
  daily_limit: {
    status: 429,
    message: `A site can be checked now ${MANUAL_LOOKS_PER_DAY} times in any 24 hours, and this one has used them. Try again later.`,
  },
  capacity: {
    status: 503,
    message: 'Too many sites are being checked right now, so nothing was started. Try again later.',
  },
  error: {
    status: 500,
    message: 'The check did not finish because of a fault on our side. Try again in a few minutes.',
  },
};

const notStarted = (why: Why): Response => {
  const { status, message } = REFUSALS[why];
  return Response.json({ started: false, why, message }, { status });
};

/**
 * "Check now" on the Timeline (issue #696): starts a manual look at one site through
 * `startManualLook`, which holds the cap and starts no check.
 *
 * It answers 404 with V2_CHECKS_PUBLIC unset or V2_MONITORING_UI off for the caller, and 401 to a
 * caller who is not signed in. Any member whose seat covers the site may ask, as for a re-check
 * (`../checks/route.ts`). The site has to be a live one of the account the caller acts in, as on the
 * Timeline: a malformed id, a removed site, one the seat does not cover and one of another account,
 * the caller's own others included, are the same 404. The request has no fields: an empty body or
 * `{}` is taken, anything else is 400.
 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!checksPublicEnabled()) return notFound();
  try {
    const sb = await supabaseServer();
    const {
      data: { user },
    } = await sb.auth.getUser();
    if (!user) return refuse(401, 'auth_required');
    if (!monitoringUiOn(user.id)) return notFound();

    const { id } = await params;
    if (!isId(id)) return notFound();
    const { data: member, error } = await sb.rpc('is_member_for_site', { p_site: id });
    if (error) throw new Error(`is_member_for_site failed: ${error.message}`);
    if (member !== true) return notFound();
    const [site, acting] = await Promise.all([readSite(sb, id), viewerFor(sb, user)]);
    if (site === null || site.removed_at !== null) return notFound();
    if (acting.kind !== 'viewer' || acting.viewer.account.id !== site.account_id) return notFound();

    if (!['', '{}'].includes((await req.text()).trim())) return refuse(400, 'invalid');

    const look = await startManualLook(manualLookDeps(), id);
    return look.started
      ? Response.json({ started: true, lookId: look.lookId })
      : notStarted(look.why);
  } catch (err) {
    Sentry.captureException(err, { tags: { route: 'api/sites/[id]/manual-look' } });
    // The function may freeze once it has answered, with the report unsent.
    await Sentry.flush(REPORT_FLUSH_MS);
    return notStarted('error');
  }
}
