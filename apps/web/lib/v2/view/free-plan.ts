/**
 * The actions of a page that shows a Free account its plan in place of what Pro has there (Timeline,
 * Alerts): the dashboard's own Pro action, for the owner, whom Plan & billing answers, and the plans.
 */
import type { SeatRole } from '../account/profile';
import { FREE_PLAN_COPY as COPY } from '../copy/free-plan';
import { action } from './account-actions';
import { proAction, type ProReader } from './dashboard-free';
import type { HeadlineAction } from './dashboard-pro';

/** What the actions read of the signed-in viewer (`AccountViewer`). */
export interface FreePlanReader {
  seat: { role: SeatRole };
  account: {
    state: ProReader['account']['state'];
    stateHistory: ProReader['account']['state_history'];
  };
}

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
