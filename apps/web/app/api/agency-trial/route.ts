import * as Sentry from '@sentry/nextjs';
import { after } from 'next/server';
import { agencyTrial } from '@/lib/billing/agency-trial';
import { supabaseCheckoutAccounts } from '@/lib/billing/checkout-v2';
import { agencySalesOpen, billingOpenTo, billingV2Enabled } from '@/lib/billing/flags';
import { refuse, seeOther } from '@/lib/billing/request-body';
import { stripeAccount } from '@/lib/billing/stripe-account';
import { accountCatalog } from '@/lib/billing/stripe-catalog';
import { resolveOrigin } from '@/lib/origin';
import { checkRateLimit } from '@/lib/rate-limit';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { supabaseServer } from '@/lib/supabase/server';
import { isFormRequest } from '@/lib/v2/account/route';
import { admittedHost } from '@/lib/v2/account/sites';
import { agencyCaptureFor } from '@/lib/v2/agency/events';
import { pricingCapture } from '@/lib/v2/pricing/events';
import { ownPaidPlan } from '@/lib/v2/pricing/read';
import { proToAgencyUpgradeFor } from '@/lib/v2/sprint-flags';
import { trialStop } from '@/lib/v2/view/agency-trial';
import { agencyCheckouts } from './_lib/checkouts';
import {
  AGENCY_TRIAL_PER_USER_PER_HOUR,
  startAgencyTrial,
  type StartedAccount,
} from './_lib/start';

const HOUR_MS = 60 * 60 * 1000;

export const runtime = 'nodejs';

const report = (message: string, extra: Readonly<Record<string, string>>) => {
  Sentry.captureMessage(message, { level: 'error', tags: { signal: message }, extra });
};

/**
 * Start the Agency trial (CC-29 D3): the second account, its first site, then CC-03's Checkout.
 * The caller's own session first (401 without one), then V2_BILLING and V2_AGENCY_SALES (404 while
 * either is off), and while paying is kept to one user (V2_BILLING_ONLY_USER) a 404 for anyone else; the
 * service-role client is made only after both. What follows: ./_lib/start.ts.
 */
export async function POST(req: Request) {
  const sb = await supabaseServer();
  const {
    data: { user },
  } = await sb.auth.getUser();
  if (!user) return refuse(401, 'auth_required');
  if (!billingV2Enabled()) return refuse(404, 'not_found');
  if (!agencySalesOpen()) return refuse(404, 'not_found');
  // While paying is kept to one user (V2_BILLING_ONLY_USER), Agency is on sale to that user alone.
  if (!billingOpenTo(user.id)) return refuse(404, 'not_found');

  const admin = supabaseAdmin();
  const checkouts = agencyCheckouts(admin);
  const now = () => new Date();
  const answer = await startAgencyTrial(
    req,
    { id: user.id, email: user.email ?? null },
    {
      rateLimit: (key) => checkRateLimit(key, AGENCY_TRIAL_PER_USER_PER_HOUR, HOUR_MS),
      admit: (site) => admittedHost(site),
      ownPlanStops: async (userId) =>
        trialStop(await ownPaidPlan(sb, userId), proToAgencyUpgradeFor(userId)),
      async startAccount(userId, name, host) {
        const { data, error } = await admin.rpc('start_agency_trial_account', {
          p_user: userId,
          p_name: name,
          p_host: host,
        });
        if (error) throw new Error(`start_agency_trial_account failed: ${error.message}`);
        const r = data as { outcome: string; account_id?: string; site_id?: string };
        return (
          r.outcome === 'trial_used'
            ? { outcome: 'trial_used' }
            : { outcome: r.outcome, accountId: r.account_id, siteId: r.site_id }
        ) as StartedAccount;
      },
      openCheckout: (accountId) => checkouts.open(accountId),
      async storeCheckout(accountId, checkout) {
        // The session is open either way; without the stored URL a second submit opens another,
        // which expires this one (CC-03's startCheckout).
        await checkouts
          .store(accountId, checkout)
          .catch((err: Error) =>
            report('agency-trial.checkout-store-failed', { accountId, reason: err.message }),
          );
      },
      checkout: (input) =>
        agencyTrial(
          {
            accounts: supabaseCheckoutAccounts(admin),
            stripe: stripeAccount(),
            catalog: accountCatalog(),
            origin: resolveOrigin(req),
            now,
            report,
          },
          input,
        ),
      capture: pricingCapture(req.headers.get('cookie')),
      firstClient: (accountId) =>
        agencyCaptureFor(req)('first_client_added', { accountId, userId: user.id }, {}),
      defer: (work) => after(work),
      now,
    },
  );
  // The page's own script posts JSON and shows the code. Without it the form is a page load, so a
  // refusal goes back to the page, which shows the same line.
  if (answer.status < 400 || !isFormRequest(req)) return answer;
  const { error } = (await answer.json()) as { error?: unknown };
  return seeOther(
    `${resolveOrigin(req)}/agency-trial?refused=${encodeURIComponent(String(error ?? 'failed'))}`,
  );
}
