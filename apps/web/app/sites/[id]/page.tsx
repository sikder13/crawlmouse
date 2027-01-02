import '../../../styles/v2/tokens.css';
import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { LiveActions } from '@/components/v2/screens/account/LiveActions';
import { FirstCheckScreen } from '@/components/v2/screens/site/FirstCheckScreen';
import { SiteScreen } from '@/components/v2/screens/site/SiteScreen';
import { checksPublicEnabled } from '@/lib/auth/flags';
import { siteOrigin } from '@/lib/site-url';
import { deployHookPath, deployHookSecret } from '@/lib/v2/account/deploy-hook';
import { featureComing, featureShown, shownFeatures } from '@/lib/feature-switch';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { seedDefaultAlertRules } from '@/lib/v2/monitor/alert-defaults';
import { sessionUser } from '@/lib/supabase/session-user';
import { isId } from '@/lib/v2/account/route';
import { readMonitoringStatus } from '@/lib/v2/account/monitoring-status';
import { readAccount, siteOfCaller, sitePacketed } from '@/lib/v2/account/pages';
import { siteLinkGate } from '@/lib/v2/account/public-links';
import { readNextChecks } from '@/lib/v2/account/sites-store';
import { viewerFor } from '@/lib/v2/account/viewer';
import { readerRole, viewAt } from '@/lib/v2/view/account';
import { accountShellView, withSwitcher } from '@/lib/v2/view/account-shell';
import { sitePage, wantsAllFixes } from '@/lib/v2/view/site';
import { inHeadOrder } from '@/lib/v2/view/under-way';
import { fixPageOf } from '@/lib/v2/fix-page';
import { noticeLine } from '@/lib/v2/copy/notices';
import { readFullRenderControl } from '@/lib/v2/account/full-render';
import { loginPath } from '@/lib/auth/login-path';
import { CheckWatch } from './CheckWatch';

export const dynamic = 'force-dynamic';

// A signed-in page: never a search result.
export const metadata: Metadata = {
  // Its own title: the root layout's default is v1's "Grade your site's internal linking".
  title: 'Site',
  robots: { index: false, follow: false },
  alternates: { canonical: null },
};

/**
 * One site of the caller's account (CC-26b D8). A 404 while V2_CHECKS_PUBLIC is off, and for a
 * malformed id, a site that does not exist, a removed one, or one on an account the caller does
 * not sit on; the sign-in page for a caller who is not signed in. It seeds the account's default
 * alert rules before it reads them (CC-28 S4).
 *
 * The page shows the site's own account, which for a caller with several seats need not be the one
 * they act in (CC-31 D2b). Then the rail says so, offers the switch to the site's account, and
 * leaves out Keep and the billing links, whose routes act on the account acted in.
 */
export default async function SitePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  if (!checksPublicEnabled()) return notFound();
  const { id } = await params;
  const { session, user } = await sessionUser();
  if (!user) redirect(loginPath(`/sites/${encodeURIComponent(id)}`));
  if (!isId(id)) notFound();
  const now = new Date();
  const site = await siteOfCaller(session, user.id, id);
  if (site === null) notFound();
  // The account's default rules exist before the page reads them (Q13), as on /alerts: a new
  // account's site lists its six rules before it ever opens /alerts or its first alert runs.
  await seedDefaultAlertRules(supabaseAdmin(), site.accountId);
  const query = await searchParams;
  // The page of the site's fixes the table lists, read with the first one (issue #572).
  const fixPage = wantsAllFixes(query) ? fixPageOf(query) : 1;
  const read = await readAccount(session, site.accountId, site.seatId, now, {
    page: fixPage,
    userId: user.id,
  });
  const { d, viewer } = read;
  // Which of them have a packet, and no packet: "Copy all as one prompt" fetches those (issue #683).
  const packeted = await sitePacketed(read, id, fixPage);
  const found = await viewerFor(session, user);
  // A caller the viewer cannot place on one account acts in none: the rail has no switcher.
  const reader =
    found.kind === 'viewer'
      ? { accounts: found.viewer.accounts, actingIn: found.viewer.account.id }
      : null;
  // The staging site's deploy hook, signed here: the view never sees the secret (Goal 1 row 20).
  // Not signed while the RISK switch hides `staging_deploys` or marks it coming: `featureShown` alone
  // is true for a feature marked coming.
  const secret =
    featureShown('staging_deploys') && !featureComing('staging_deploys')
      ? deployHookSecret()
      : null;
  const staging = d.sites.find((s) => s.staging_of_site_id === id);
  const host = d.sites.find((s) => s.id === id)?.host;
  // The scheduler's own column (CC-28 D8), read once the caller's seat is established.
  const page = sitePage(d, viewer, id, await readNextChecks(supabaseAdmin(), [id]), {
    allFixes: wantsAllFixes(query),
    fixPage,
    packeted,
    features: shownFeatures(),
    link: host
      ? await siteLinkGate(supabaseAdmin(), site.accountId, { id, host })
      : { gate: 'unknown', hiddenCheckIds: [] },
    deployHookUrl:
      staging && secret
        ? `${siteOrigin()}${deployHookPath(staging.id, staging.created_at, secret)}`
        : null,
  });
  const asked = noticeLine(query, d.accounts[0]!.timezone, undefined, host);
  // Row 17: the full-render control (Pro, Agency) or the plan line (Free), for the site's account.
  const account = viewAt(d, viewer);
  const [fullRender, monitoring] =
    page.kind === 'site'
      ? await Promise.all([
          readFullRenderControl(supabaseAdmin(), site.accountId, id, now.getTime()),
          // Today's monitoring status (issue #696), for a reader acting in the site's account: the
          // Timeline and "Check now" it leads to answer for no other.
          reader?.actingIn === site.accountId
            ? readMonitoringStatus(
                session,
                { userId: user.id, tier: account.tier, timezone: account.account.timezone },
                d.sites.filter((s) => s.id === id),
                now,
              )
            : null,
        ])
      : [null, null];
  // The check under way the page is about; while there is one, the page keeps its head current.
  const [flight] = inHeadOrder(account.inFlight.filter((f) => f.siteId === id));
  const underWay = flight ? d.checks.find((c) => c.id === flight.checkId) : undefined;
  // The address keeps the notice while the page reloads itself: once the check asked for has ended,
  // the page shows what it found, and "it starts on its own" is no longer true.
  const notice =
    asked?.code === 'check_asked' && (!flight || flight.status === 'deferred') ? null : asked;
  return (
    <LiveActions>
      <CheckWatch
        siteId={id}
        check={underWay ? { id: underWay.id, until: underWay.deferred_until } : null}
        readAt={now.toISOString()}
      >
        {page.kind === 'site' ? (
          <SiteScreen
            data={page.site}
            shell={accountShellView(account, 'Sites', {
              role: readerRole(account) ?? 'developer',
              ...reader,
            })}
            notice={notice}
            fullRender={fullRender}
            monitoring={monitoring?.[0]}
          />
        ) : (
          <FirstCheckScreen
            data={
              reader
                ? withSwitcher(page.first, reader.accounts, site.accountId, reader.actingIn)
                : page.first
            }
            notice={notice}
          />
        )}
      </CheckWatch>
    </LiveActions>
  );
}
