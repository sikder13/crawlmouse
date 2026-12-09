/**
 * The Pro dashboard's preview states (v2-dashboard-pro.html's frames), from the bad-site fixture:
 * as it stands ("change"), with the latest windows emptied ("quiet"), and with a failed payment
 * ("payfail").
 */
import { fixture } from '../../../../lib/v2/fixtures';
import { proDashboardView, type ProDashboardView } from '../../../../lib/v2/view/dashboard-pro';
import { resultChecks, viewAt } from '../../../../lib/v2/view/account';

const BAD_ACCOUNT = 'a0000000-0000-4000-8000-000000000001';

export type ProDashboardState = 'change' | 'quiet' | 'payfail';

export function proDashboardPreview(state: ProDashboardState): ProDashboardView {
  const d = structuredClone(fixture('bad-site'));
  const viewer = { accountId: BAD_ACCOUNT, now: d.as_of };
  if (state === 'quiet') {
    const v = viewAt(d, viewer);
    const latest = new Set(d.sites.map((s) => resultChecks(v, s.id).at(-1)?.id));
    d.changes = d.changes.filter((c) => !latest.has(c.check_id));
  }
  if (state === 'payfail') {
    d.accounts[0]!.state = 'past_due';
    d.accounts[0]!.state_history.push({ state: 'past_due', since: '2026-10-30T09:00:00Z' });
  }
  return proDashboardView(d, viewer);
}
