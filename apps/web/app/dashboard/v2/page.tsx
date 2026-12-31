import '../../../styles/v2/tokens.css';
import * as Sentry from '@sentry/nextjs';
import { notFound, redirect } from 'next/navigation';
import { Suspense } from 'react';
import { checksPublicEnabled } from '@/lib/auth/flags';
import { shownFeatures } from '@/lib/feature-switch';
import { AccountStateScreen } from '@/components/v2/screens/account/AccountStateScreen';
import { LiveActions } from '@/components/v2/screens/account/LiveActions';
import {
  DashboardFirstScreen,
  DashboardScreen,
  Earlier,
  LowerSections,
} from '@/components/v2/screens/dashboard/DashboardScreen';
import { ProDashboardScreen } from '@/components/v2/screens/dashboard-pro/ProDashboardScreen';
import { SectionsSkeleton } from '@/components/v2/screens/support/RouteSkeleton';
import { VisuallyHidden } from '@/components/v2/VisuallyHidden';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { supabaseServer } from '@/lib/supabase/server';
import { supabaseAlertRulePorts } from '@/lib/v2/account/alert-rules';
import { held } from '@/lib/v2/account/dataset';
import { readMonitoringStatus } from '@/lib/v2/account/monitoring-status';
import { startAccount } from '@/lib/v2/account/pages';
import { readNextChecks } from '@/lib/v2/account/sites-store';
import { loadViewer } from '@/lib/v2/account/viewer';
import { reachedByRewrite } from '@/lib/v2/rewrite-target';
import type { AccountDataset } from '@/lib/v2/view/account';
import { withSwitcher } from '@/lib/v2/view/account-shell';
import {
  dashboardView,
  withoutTrialOffer,
  type DashboardView,
  type EarlierAudit,
} from '@/lib/v2/view/dashboard';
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
 *
 * It returns once its first screen can be drawn; what is under that is streamed after it, from the
 * same reads of the same caller (issue #773).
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
  // The viewer is verified: every read below begins as soon as what it needs has answered (issue
  // #773), and each handles its own failure from the start.
  const { load, viewer } = startAccount(session, account.id, seat.id, now, { userId });
  // The scheduler's own column (CC-28 D8), for the sites the caller's session read.
  const nextRead = held(load.siteIds.then((ids) => readNextChecks(supabaseAdmin(), ids)));
  // Today's monitoring status of the same sites (issue #696); with its switch off, no read.
  const monitoringRead = held(
    load.sites.then((sites) =>
      readMonitoringStatus(session, { userId, tier, timezone: account.timezone }, sites, now),
    ),
  );
  // The signed-in viewer's own v1 audits (CC-36 D5): their id, not the account owner's, since a
  // v1 audit id is a capability URL. A failed read is reported and the line left out: it is not
  // worth the dashboard.
  const earlierRead = readEarlierAudits(supabaseAdmin(), userId, now).catch(
    (cause: unknown): EarlierAudit[] => {
      Sentry.captureException(cause);
      return [];
    },
  );
  // Whether Slack is connected, for the set-up list. Only that it is set reaches the view. A
  // failed read is reported and taken as not set: the list then offers Slack again.
  const slackRead = supabaseAlertRulePorts(supabaseAdmin())
    .slackLast4(account.id)
    .catch((cause: unknown) => {
      Sentry.captureException(cause);
      return null;
    });
  const query = await searchParams;
  // The form a plan's limit refuses here is the add-site form: its notice names the limit.
  const notice = noticeLine(query, account.timezone, tier);

  // Pro and a running trial see the Pro design (v2-dashboard-pro.html); Free and Agency keep this
  // one. Its headline is chosen from every record, the fixes and their events too, and no section
  // under it has a read of its own, so it is sent whole.
  if (seesProPages({ tier, kind: account.kind })) {
    const d = await load.whole;
    const next = await nextRead;
    return (
      <LiveActions>
        <ProDashboardScreen
          data={withSwitcher(proDashboardView(d, viewer, next, seat.role), accounts, account.id)}
          notice={notice}
          monitoring={await monitoringRead}
        />
      </LiveActions>
    );
  }

  const early = await load.first;
  const next = await nextRead;
  const monitoring = await monitoringRead;
  const viewOf = (d: AccountDataset, slack = false, earlier: readonly EarlierAudit[] = []) =>
    withSwitcher(
      // The Goal 1 switch's record: the set-up card offers nothing it hides (D-16).
      withoutTrialOffer(
        dashboardView(
          withSlackConnected(d, account.id, slack),
          viewer,
          next,
          earlier,
          shownFeatures(),
        ),
        query,
      ),
      accounts,
      account.id,
    );
  const drawn = viewOf(early);
  // Free's headline and a first run's header each name a fix: those wait for the fixes.
  const top = drawn.free || drawn.firstRun ? viewOf(await load.whole) : drawn;
  if (top.free)
    return (
      <LiveActions>
        <DashboardScreen data={top} notice={notice} />
      </LiveActions>
    );
  const whole = held(
    Promise.all([load.whole, slackRead, earlierRead]).then(([d, slackLast4, earlier]) =>
      viewOf(d, slackLast4 !== null, earlier),
    ),
  );
  return (
    <LiveActions>
      <DashboardFirstScreen data={top} notice={notice} monitoring={monitoring}>
        {top.sites.rows.length === 0 ? (
          // No site yet: the sites card, with the page's one action, is the first screen. Only its
          // earlier-audits line may still be on its way.
          <LowerSections
            data={viewOf(early, (await slackRead) !== null)}
            earlier={
              <Suspense fallback={<VisuallyHidden>Loading your earlier audits</VisuallyHidden>}>
                <EarlierOnceRead view={whole} />
              </Suspense>
            }
          />
        ) : (
          <Suspense fallback={<SectionsSkeleton label="the rest of the dashboard" />}>
            <LowerOnceRead view={whole} />
          </Suspense>
        )}
      </DashboardFirstScreen>
    </LiveActions>
  );
}

/** The sections under the first screen, streamed after it. A failed read is the route's error. */
async function LowerOnceRead({ view }: { view: Promise<DashboardView> }) {
  return <LowerSections data={await view} />;
}

/** The viewer's earlier audits in the sites card, streamed after it; nothing when there are none. */
async function EarlierOnceRead({ view }: { view: Promise<DashboardView> }) {
  const { earlier } = await view;
  return earlier ? <Earlier earlier={earlier} /> : null;
}
