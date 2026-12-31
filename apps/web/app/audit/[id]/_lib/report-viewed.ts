import { headers } from 'next/headers';
import { after } from 'next/server';
import { captureServerEvent, visitorDistinctId } from '../../../../lib/analytics-server';
import { supabaseAdmin } from '../../../../lib/supabase/admin';
import { checkRef } from '../../../../lib/v2/pipeline/public';

/**
 * S-12: `report_viewed {kind: 'audit', check_ref}` when an audit's own result page is drawn. Sent
 * from the server, as every `report_viewed` is (A-2: no server event is sent again from the
 * browser), with the request's cookie for the visitor's consent. `kind: 'audit'` keeps it apart
 * from a public report's `v1` and `v2`. It names the check by its reference, never its id; the
 * distinct id is the visitor's consented browser id, else the check's reference.
 */
export function sendReportViewed(
  checkId: string,
  request: { cookie: string | null; userAgent: string | null },
  accountId: string | null,
  capture: typeof captureServerEvent = captureServerEvent,
): Promise<void> {
  const ref = checkRef(checkId);
  return capture(request.cookie, {
    event: 'report_viewed',
    distinctId: visitorDistinctId(request.cookie, null, `check:${ref}`),
    // The account that keeps the check's site, or null for a check no account keeps: what
    // `captureServerEvent` reads to mark an event about an internal account (CC-33 D1).
    accountId,
    properties: { kind: 'audit', check_ref: ref },
    userAgent: request.userAgent,
  });
}

/**
 * The account that keeps `checkId`'s site, or null for a check no account keeps. A failed read
 * answers null, so the event is sent unmarked rather than not at all (as the report route does).
 */
export async function accountKeepingCheck(checkId: string): Promise<string | null> {
  try {
    const admin = supabaseAdmin();
    const check = await admin.from('checks').select('site_id').eq('id', checkId).maybeSingle();
    const siteId = (check.data as { site_id: string | null } | null)?.site_id ?? null;
    if (check.error || siteId === null) return null;
    const site = await admin.from('sites').select('account_id').eq('id', siteId).maybeSingle();
    if (site.error) return null;
    return (site.data as { account_id: string | null } | null)?.account_id ?? null;
  } catch {
    return null;
  }
}

/**
 * Schedules `sendReportViewed` for after the response, with this request's cookie and user agent.
 * An event never fails the page: outside a request (a test rendering the route) nothing is sent.
 *
 * `keptBy` is the account that keeps the check's site, or null for none, from a caller that has read
 * the site; without it, `accountKeepingCheck` reads it.
 */
export async function reportViewedAfterResponse(
  checkId: string,
  keptBy?: string | null,
): Promise<void> {
  try {
    const h = await headers();
    const request = { cookie: h.get('cookie'), userAgent: h.get('user-agent') };
    after(async () => {
      const accountId = keptBy === undefined ? await accountKeepingCheck(checkId) : keptBy;
      await sendReportViewed(checkId, request, accountId);
    });
  } catch {
    // No request scope: nothing to send.
  }
}
