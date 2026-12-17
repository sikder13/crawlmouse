import { headers } from 'next/headers';
import { after } from 'next/server';
import { captureServerEvent, visitorDistinctId } from '../../../../lib/analytics-server';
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
  capture: typeof captureServerEvent = captureServerEvent,
): Promise<void> {
  const ref = checkRef(checkId);
  return capture(request.cookie, {
    event: 'report_viewed',
    distinctId: visitorDistinctId(request.cookie, null, `check:${ref}`),
    properties: { kind: 'audit', check_ref: ref },
    userAgent: request.userAgent,
  });
}

/**
 * Schedules `sendReportViewed` for after the response, with this request's cookie and user agent.
 * An event never fails the page: outside a request (a test rendering the route) nothing is sent.
 */
export async function reportViewedAfterResponse(checkId: string): Promise<void> {
  try {
    const h = await headers();
    const request = { cookie: h.get('cookie'), userAgent: h.get('user-agent') };
    after(() => sendReportViewed(checkId, request));
  } catch {
    // No request scope: nothing to send.
  }
}
