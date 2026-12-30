import '../../../styles/v2/tokens.css';
import * as Sentry from '@sentry/nextjs';
import { notFound, redirect } from 'next/navigation';
import { checksPublicEnabled } from '@/lib/auth/flags';
import { shownFeatures } from '@/lib/feature-switch';
import { AccountStateScreen } from '@/components/v2/screens/account/AccountStateScreen';
import { LiveActions } from '@/components/v2/screens/account/LiveActions';
import { DashboardScreen } from '@/components/v2/screens/dashboard/DashboardScreen';
import { ProDashboardScreen } from '@/components/v2/screens/dashboard-pro/ProDashboardScreen';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { supabaseServer } from '@/lib/supabase/server';
import { supabaseAlertRulePorts } from '@/lib/v2/account/alert-rules';
import { readMonitoringStatus } from '@/lib/v2/account/monitoring-status';
import { readAccount } from '@/lib/v2/account/pages';
import { readNextChecks } from '@/lib/v2/account/sites-store';
import { loadViewer } from '@/lib/v2/account/viewer';
import { reachedByRewrite } from '@/lib/v2/rewrite-target';
import { withSwitcher } from '@/lib/v2/view/account-shell';
import { dashboardView, withoutTrialOffer } from '@/lib/v2/view/dashboard';
import { proDashboardView } from '@/lib/v2/view/dashboard-pro';
import { seesProPages } from '@/lib/v2/view/pro-pages';
import { withSlackConnected } from '@/lib/v2/view/integrations';
import { noticeLine } from '@/lib/v2/copy/notices';
import { readEarlierAudits } from './earlier-audits';
import { loginPath } from '@/lib/auth/login-path';

// Read per request: a build with the flag off would otherwise prerender this page as its 404.
export const dynamic = 'force-dynamic';

// Signed-in application surface, as v1's /dashboard: never a search result.
export const metadata = {
  // Its own title: the root layout's default is v1's "Grade your site's internal linking".
  title: 'Dashboard',
  robots: { index: false, follow: true },
  alternates: { canonical: '/dashboard' },
};

/**
 * The v2 dashboard (CC-26b D8). With V2_CHECKS_PUBLIC on, the middleware rewrites `/dashboard` here;
 * v1's `app/dashboard/page.tsx` imports nothing of it, so neither this page nor its stylesheets are
 * in v1's graph. With the flag off it is a 404, reached or not. It shows the account the caller
 * acts in, and for a caller with seats on several accounts its rail has the switcher (CC-31 D2b).
 */
export default async function V2Dashboard({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  if (!checksPublicEnabled()) return notFound();
  // Only through the middleware's rewrite of /dashboard: the page has no address of its own.
  if (!(await reachedByRewrite())) return notFound();
  const r = await loadViewer();
  if (r.kind === 'signed_out') redirect(loginPath('/dashboard'));
  if (r.kind !== 'viewer') return <AccountStateScreen state={r.kind} />;
  const { account, seat, accounts, tier, userId } = r.viewer;
  const now = new Date();
  const session = await supabaseServer();
  const { d, viewer } = await readAccount(session, account.id, seat.id, now, { userId });
  const [next, earlier, slackLast4, monitoring] = await Promise.all([
    // The scheduler's own column (CC-28 D8), for the sites the caller's session read.
    readNextChecks(
      supabaseAdmin(),
      d.sites.map((s) => s.id),
    ),
    // The signed-in viewer's own v1 audits (CC-36 D5): their id, not the account owner's, since a
    // v1 audit id is a capability URL. A failed read is reported and the line left out: it is not
    // worth the dashboard.
    readEarlierAudits(supabaseAdmin(), userId, now).catch((cause: unknown) => {
      Sentry.captureException(cause);
      return [];
    }),
    // Whether Slack is connected, for the set-up list. Only that it is set reaches the view. A
    // failed read is reported and taken as not set: the list then offers Slack again.
    supabaseAlertRulePorts(supabaseAdmin())
      .slackLast4(account.id)
      .catch((cause: unknown) => {
        Sentry.captureException(cause);
        return null;
      }),
    // Today's monitoring status of the same sites (issue #696); with its switch off, no read.
    readMonitoringStatus(session, { userId, tier, timezone: account.timezone }, d.sites, now),
  ]);
  const query = await searchParams;
  // Pro and a running trial see the Pro design (v2-dashboard-pro.html); Free and Agency keep this one.
  if (seesProPages({ tier, kind: account.kind }))
    return (
      <LiveActions>
        <ProDashboardScreen
          data={withSwitcher(proDashboardView(d, viewer, next, seat.role), accounts, account.id)}
          notice={noticeLine(query, account.timezone, tier)}
          monitoring={monitoring}
        />
      </LiveActions>
    );
  return (
    <LiveActions>
      <DashboardScreen
        data={withSwitcher(
          // The Goal 1 switch's record: the set-up card offers nothing it hides (D-16).
          withoutTrialOffer(
            dashboardView(
              withSlackConnected(d, account.id, slackLast4 !== null),
              viewer,
              next,
              earlier,
              shownFeatures(),
            ),
            query,
          ),
          accounts,
          account.id,
        )}
        // The form a plan's limit refuses here is the add-site form: its notice names the limit.
        notice={noticeLine(query, account.timezone, tier)}
        monitoring={monitoring}
      />
    </LiveActions>
  );
}
