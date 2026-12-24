import { checksPublicEnabled } from '@/lib/auth/flags';
import { checkRateLimit } from '@/lib/rate-limit';
import { siteUrl } from '@/lib/site-url';
import { supabaseServer } from '@/lib/supabase/server';
import { isId, notFound, paywall, refuse } from '@/lib/v2/account/route';
import { viewerFor } from '@/lib/v2/account/viewer';
import { agencyCaptureFor } from '@/lib/v2/agency/events';
import { loadCheckFor } from '@/lib/v2/pipeline/load-for';
import { requestAccess } from '@/lib/v2/pipeline/public-deps';
import { reportFileName } from '@/lib/v2/reports/file-name';
import { renderOnePager } from '@/lib/v2/reports/one-pager';
import { onePagerLive } from '@/lib/v2/reports/one-pager-offer';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
// The file is made inside the request, as a report is (app/api/reports/route.ts).
export const maxDuration = 60;

/** One-pagers an account may make in an hour, failing closed; a seat of any role spends it. */
const PER_ACCOUNT_HOUR = 30;
const HOUR_MS = 60 * 60 * 1000;

/** The answer is the caller's own, so nothing between them and here keeps it. */
const PRIVATE = { 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' } as const;

type Context = { params: Promise<{ id: string }> };

/**
 * An audit as a prospect one-pager (S-540): the PDF itself, made now and stored nowhere.
 *
 * In order: 404 with V2_CHECKS_PUBLIC unset or the agency features not live; 401 signed out; 404 for
 * an id that is not one; 409 when the caller acts in no account or has not chosen which; 402
 * `agencyBranding` unless that account is on Agency; 403 `role_refused` for a seat `seat_may` refuses
 * `export_report`; 429 `rate_limited` past the account's hourly bound, failing closed. Then the audit
 * is read by the audit pages' own rule (`readableCheck`): one nobody keeps by its id, a kept one by a
 * member of its account, and 404 for any other; 409 `not_ready` unless it has a result.
 */
export async function GET(req: Request, { params }: Context) {
  if (!checksPublicEnabled()) return notFound();
  if (!onePagerLive()) return notFound();
  const sb = await supabaseServer();
  const {
    data: { user },
  } = await sb.auth.getUser();
  if (!user) return refuse(401, 'auth_required', {}, PRIVATE);

  const { id } = await params;
  if (!isId(id)) return notFound();
  const result = await viewerFor(sb, user);
  if (result.kind === 'ambiguous') return refuse(409, 'account_ambiguous', {}, PRIVATE);
  if (result.kind !== 'viewer') return refuse(409, 'no_account', {}, PRIVATE);
  const { account, gates } = result.viewer;
  if (!gates.agencyBranding) return paywall('agencyBranding');
  const { data: allowed, error } = await sb.rpc('seat_may', {
    p_account: account.id,
    p_action: 'export_report',
  });
  if (error) throw new Error(`seat_may failed: ${error.message}`);
  if (allowed !== true) return refuse(403, 'role_refused', {}, PRIVATE);

  const limit = await checkRateLimit(`one-pager:account:${account.id}`, PER_ACCOUNT_HOUR, HOUR_MS, {
    failClosed: true,
  });
  if (!limit.allowed) {
    const seconds = Math.max(1, Math.ceil((limit.resetAt.getTime() - Date.now()) / 1000));
    return refuse(429, 'rate_limited', {}, { ...PRIVATE, 'retry-after': String(seconds) });
  }

  const { deps, viewer } = await requestAccess();
  const read = await loadCheckFor(deps, id, viewer, 'into-errors');
  if (read === null) return notFound();
  if (read.state !== 'ready') return refuse(409, 'not_ready', {}, PRIVATE);

  const { dataset, checkId, host } = read;
  const bytes = await renderOnePager({ dataset, checkId }, { home: siteUrl('/') });
  await agencyCaptureFor(req)(
    'report_generated',
    { accountId: account.id, userId: user.id },
    { kind: 'prospect_one_pager', format: 'pdf' },
  );
  const name = reportFileName({
    host,
    createdAt: new Date().toISOString(),
    kind: 'prospect_one_pager',
    format: 'pdf',
  });
  return new Response(bytes as BodyInit, {
    headers: {
      ...PRIVATE,
      'content-type': 'application/pdf',
      'content-disposition': `attachment; filename="${name}"`,
    },
  });
}
