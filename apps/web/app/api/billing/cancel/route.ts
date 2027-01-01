import { supabaseServer } from '@/lib/supabase/server';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { resolveOrigin } from '@/lib/origin';
import {
  cancelResponse,
  cancelSubscription,
  keepSubscription,
  parseCancel,
  supabaseCancelAccounts,
} from '@/lib/billing/cancel';
import { billingV2Enabled } from '@/lib/billing/flags';
import { refuseBilling } from '@/lib/billing/refusal-page';
import { requestedAccountId } from '@/lib/billing/owner';
import { chosenInHeader } from '@/lib/v2/account/viewer-cookie';
import { readBody, refuse } from '@/lib/billing/request-body';
import { stripeAccount } from '@/lib/billing/stripe-account';

/**
 * Cancel the account's plan (CC-03 D8): the first post asks, the second (`confirm`) cancels.
 * `keep` withdraws a cancellation that has not taken effect. A 404
 * with V2_BILLING unset. The account must answer 'owner' to the caller's own session before the
 * service-role client is made.
 */
export async function POST(req: Request) {
  const sb = await supabaseServer();
  const {
    data: { user },
  } = await sb.auth.getUser();
  if (!user) {
    return billingV2Enabled()
      ? refuseBilling(req, 401, 'auth_required')
      : refuse(401, 'auth_required');
  }
  if (!billingV2Enabled()) return refuse(404, 'not_found');

  const body = await readBody(req);
  const input = body && parseCancel(body);
  if (!body || !input) return refuseBilling(req, 400, 'invalid');
  const target = await requestedAccountId(
    sb,
    user.id,
    input.accountId,
    chosenInHeader(req.headers.get('cookie')),
  );
  if (!target.ok) return refuseBilling(req, target.status, target.error);
  const { data: role, error: roleError } = await sb.rpc('member_role', {
    p_account: target.accountId,
  });
  if (roleError) throw new Error(`member_role failed: ${roleError.message}`);
  if (role !== 'owner') return refuseBilling(req, 403, 'not_owner');

  const deps = {
    accounts: supabaseCancelAccounts(supabaseAdmin()),
    stripe: stripeAccount(),
    now: () => new Date(),
  };
  const result = input.keep
    ? await keepSubscription(deps, target.accountId)
    : await cancelSubscription(deps, { accountId: target.accountId, confirmed: input.confirmed });
  if (!result.ok) return refuseBilling(req, result.status, result.error, result.detail);
  return cancelResponse(body.kind, resolveOrigin(req), result);
}
