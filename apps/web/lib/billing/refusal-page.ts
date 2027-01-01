/**
 * A billing route's refusal, answered for what sent it. A script's JSON gets `refuse()`'s
 * `{error, …detail}`. A form is a page load, so it goes to a page that says why: Settings › Plan with
 * the code as `billing` (BILLING_NOTICES, lib/v2/copy/billing-notices.ts), the dashboard for someone
 * whose seat is not the owner's, whom Settings › Plan does not serve, or sign-in for no session.
 * Those pages are served by V2_CHECKS_PUBLIC; with it off a form gets the JSON too.
 */
import { checksPublicEnabled } from '../auth/flags';
import { loginPath } from '../auth/login-path';
import { resolveOrigin } from '../origin';
import { isFormRequest, noticeTo } from '../v2/account/route';
import type { BillingNoticeCode } from '../v2/copy/billing-notices';
import { refuse, seeOther } from './request-body';

export const planPageWith = (code: BillingNoticeCode | 'kept') => `/settings/plan?billing=${code}`;

export function refuseBilling(
  req: Request,
  status: number,
  error: BillingNoticeCode | 'auth_required' | 'not_owner' | 'account_ambiguous',
  detail?: Readonly<Record<string, string>>,
): Response {
  if (!isFormRequest(req) || !checksPublicEnabled()) return refuse(status, error, detail);
  if (error === 'not_owner') return noticeTo('/dashboard', 'plan_owner_only');
  if (error === 'account_ambiguous') return noticeTo('/dashboard', 'account_ambiguous');
  const path = error === 'auth_required' ? loginPath('/settings/plan') : planPageWith(error);
  return seeOther(`${resolveOrigin(req)}${path}`);
}
