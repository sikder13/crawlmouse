import * as Sentry from '@sentry/nextjs';
import { checksPublicEnabled } from '@/lib/auth/flags';
import { supabaseCheckoutAccounts } from '@/lib/billing/checkout-v2';
import { agencySalesOpen, billingOpenTo, billingV2Enabled } from '@/lib/billing/flags';
import { requestedAccountId } from '@/lib/billing/owner';
import { readBody, refuse, respond, seeOther } from '@/lib/billing/request-body';
import { stripeAccount } from '@/lib/billing/stripe-account';
import { accountCatalog } from '@/lib/billing/stripe-catalog';
import { accountUpgradeConfiguration } from '@/lib/billing/upgrade-config';
import { parseUpgrade, upgradeReturnPath, upgradeToAgency } from '@/lib/billing/upgrade-v2';
import { resolveOrigin } from '@/lib/origin';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { supabaseServer } from '@/lib/supabase/server';
import { isFormRequest, noticeTo } from '@/lib/v2/account/route';
import { chosenInHeader } from '@/lib/v2/account/viewer-cookie';
import { proToAgencyUpgradeFor } from '@/lib/v2/sprint-flags';

export const runtime = 'nodejs';

const report = (message: string, extra: Readonly<Record<string, string>>) => {
  Sentry.captureMessage(message, { level: 'error', tags: { signal: message }, extra });
};

/**
 * Upgrade the account's own Pro subscription to Agency, monthly or yearly (lib/billing/upgrade-v2.ts):
 * the owner is sent to Stripe's page for that one change. A 404 while V2_BILLING, V2_AGENCY_SALES,
 * V2_CHECKS_PUBLIC (which serves the page it returns to) or V2_PRO_TO_AGENCY_UPGRADE is off for the
 * caller. The account must answer 'owner' to the caller's own session before the service-role client
 * is made. A refused form goes back to Settings › Plan with the reason, or to the dashboard for
 * someone who is not the owner, whom Settings › Plan does not serve; JSON gets the reason.
 */
export async function POST(req: Request) {
  const sb = await supabaseServer();
  const {
    data: { user },
  } = await sb.auth.getUser();
  if (!user) return refuse(401, 'auth_required');
  if (!billingV2Enabled()) return refuse(404, 'not_found');
  if (!agencySalesOpen()) return refuse(404, 'not_found');
  if (!checksPublicEnabled()) return refuse(404, 'not_found');
  if (!proToAgencyUpgradeFor(user.id)) return refuse(404, 'not_found');

  const form = isFormRequest(req);
  const origin = resolveOrigin(req);
  const answer = (status: number, code: string) =>
    form ? seeOther(`${origin}${upgradeReturnPath(code)}`) : refuse(status, code);
  // While paying is kept to one user, nobody else is sent to pay.
  if (!billingOpenTo(user.id)) return answer(403, 'unavailable');

  const body = await readBody(req);
  const input = body && parseUpgrade(body);
  if (!body || !input) return answer(400, 'invalid');
  const target = await requestedAccountId(
    sb,
    user.id,
    input.accountId,
    chosenInHeader(req.headers.get('cookie')),
  );
  if (!target.ok) {
    if (!form) return refuse(target.status, target.error);
    return noticeTo(
      '/dashboard',
      target.error === 'not_owner' ? 'plan_owner_only' : 'account_ambiguous',
    );
  }
  const { data: role, error: roleError } = await sb.rpc('member_role', {
    p_account: target.accountId,
  });
  if (roleError) throw new Error(`member_role failed: ${roleError.message}`);
  if (role !== 'owner') {
    return form ? noticeTo('/dashboard', 'plan_owner_only') : refuse(403, 'not_owner');
  }

  const result = await upgradeToAgency(
    {
      accounts: supabaseCheckoutAccounts(supabaseAdmin()),
      stripe: stripeAccount(),
      catalog: accountCatalog(),
      configuration: accountUpgradeConfiguration,
      origin,
      report,
    },
    { accountId: target.accountId, interval: input.interval },
  );
  return result.ok ? respond(body.kind, result.url) : answer(result.status, result.code);
}
