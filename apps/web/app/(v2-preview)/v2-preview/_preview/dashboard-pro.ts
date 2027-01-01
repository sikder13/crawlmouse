/**
 * The Pro dashboard's preview states (v2-dashboard-pro.html's frames), from the bad-site fixture:
 * as it stands ("change"), with the latest windows emptied ("quiet"), with a failed payment
 * ("payfail"), on paid Pro set to end ("ending"), at the first result ("done", Sat 24 Oct 22:45 EDT) and while Fix 02's re-check runs
 * ("waiting", Wed 28 Oct 16:03 EDT).
 */
import { fixture } from '../../../../lib/v2/fixtures';
import { proDashboardView, type ProDashboardView } from '../../../../lib/v2/view/dashboard-pro';
import { resultChecks, viewAt } from '../../../../lib/v2/view/account';

const BAD_ACCOUNT = 'a0000000-0000-4000-8000-000000000001';

export type ProDashboardState = 'change' | 'quiet' | 'payfail' | 'done' | 'waiting' | 'ending';

const AT: Partial<Record<ProDashboardState, string>> = {
  done: '2026-10-25T02:45:00Z',
  waiting: '2026-10-28T20:03:00Z',
};

export function proDashboardPreview(state: ProDashboardState): ProDashboardView {
  const d = structuredClone(fixture('bad-site'));
  const viewer = { accountId: BAD_ACCOUNT, now: AT[state] ?? d.as_of };
  if (state === 'quiet') {
    const v = viewAt(d, viewer);
    const latest = new Set(d.sites.map((s) => resultChecks(v, s.id).at(-1)?.id));
    d.changes = d.changes.filter((c) => !latest.has(c.check_id!));
  }
  if (state === 'payfail') {
    d.accounts[0]!.state = 'past_due';
    d.accounts[0]!.state_history.push({ state: 'past_due', since: '2026-10-30T09:00:00Z' });
  }
  if (state === 'ending') {
    const a = d.accounts[0]!;
    a.state = 'pro';
    a.state_history.push({ state: 'pro', since: '2026-10-30T09:00:00Z' });
    a.trial_ends_at = null;
    a.billing_period_months = 1;
    // A billed plan with no renewal date is one set to end (`accountFromRow`).
    a.renews_at = null;
    return proDashboardView({ ...d, planEnds: { [a.id]: '2026-11-08T10:00:00Z' } }, viewer);
  }
  return proDashboardView(d, viewer);
}
