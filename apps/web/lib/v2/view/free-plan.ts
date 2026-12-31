/**
 * The actions of a page that shows a Free account its plan in place of what Pro has there (Timeline,
 * Alerts): the dashboard's own Pro action, for the owner, whom Plan & billing answers, and the plans.
 */
import type { AccountViewer } from '../account/viewer-read';
import { FREE_PLAN_COPY as COPY } from '../copy/free-plan';
import { action } from './account-actions';
import { proAction } from './dashboard-free';
import type { HeadlineAction } from './dashboard-pro';

export type FreePlanReader = {
  seat: Pick<AccountViewer['seat'], 'role'>;
  account: Pick<AccountViewer['account'], 'state' | 'stateHistory'>;
};

export function freePlanActions({ seat, account }: FreePlanReader): HeadlineAction[] {
  const pro = proAction(
    { account: { state: account.state, state_history: account.stateHistory } },
    null,
  );
  const plans = action('pricing', COPY.comparePlans);
  return [
    ...(seat.role === 'owner' ? [{ label: pro.label, href: pro.href, primary: true }] : []),
    { label: plans.label, href: plans.href, primary: false },
  ];
}
