import { FREE_PLAN_COPY } from '../../../../lib/v2/copy/free-plan';
import type { ShellView } from '../../../../lib/v2/view/account-shell';
import type { HeadlineAction } from '../../../../lib/v2/view/dashboard-pro';
import { AccountFrame } from '../account/AccountFrame';
import { HeadlineCard } from '../dashboard-pro/ProDashboardScreen';

/** Alerts for an account on Free, whose sites are not watched: what Pro sends, and no incident list. */
export function AlertsFreePlan({
  shell,
  actions,
}: {
  shell: ShellView;
  actions: HeadlineAction[];
}) {
  const { meta, title, body } = FREE_PLAN_COPY.alerts;
  return (
    <AccountFrame shell={shell}>
      <HeadlineCard h={{ situation: 'free', meta, title, lead: body, actions, evidence: null }} />
    </AccountFrame>
  );
}
