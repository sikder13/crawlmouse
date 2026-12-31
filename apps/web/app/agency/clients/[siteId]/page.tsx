import '../../../../styles/v2/tokens.css';
import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { LiveActions } from '@/components/v2/screens/account/LiveActions';
import { ClientScreen } from '@/components/v2/screens/agency/ClientScreen';
import { MatrixScreen } from '@/components/v2/screens/agency/MatrixScreen';
import { FirstCheckScreen } from '@/components/v2/screens/site/FirstCheckScreen';
import { checksPublicEnabled } from '@/lib/auth/flags';
import { readMonitoringStatus } from '@/lib/v2/account/monitoring-status';
import { readAccount } from '@/lib/v2/account/pages';
import { viewerFor } from '@/lib/v2/account/viewer';
import { openClient } from '@/lib/v2/agency/client-page';
import { readAlertContacts } from '@/lib/v2/agency/client-routes';
import { noticeLine } from '@/lib/v2/copy/notices';
import { agencyTodayOn } from '@/lib/v2/screen-flags';
import { viewAt } from '@/lib/v2/view/account';
import { agencyClientView } from '@/lib/v2/view/agency-client';
import { agencyGate } from '@/lib/v2/view/agency-matrix';
import { loginPath } from '@/lib/auth/login-path';

export const dynamic = 'force-dynamic';

// A signed-in page: never a search result.
export const metadata: Metadata = {
  title: 'Client',
  robots: { index: false, follow: false },
  alternates: { canonical: null },
};

/**
 * One client of an agency (CC-31 D5). A 404 while V2_CHECKS_PUBLIC is off, and for a malformed id,
 * a site that does not exist, a removed one, a staging copy, and a site the caller's seat does not
 * cover (`openClient` reads it with the caller's own client, whose row policy is
 * `is_member_for_site`); the sign-in page for a caller who is not signed in. On an account below
 * Agency the page is the gate.
 *
 * As the site page does, it shows the site's own account, which need not be the one the caller acts
 * in: then the rail offers the switch.
 */
export default async function ClientPage({
  params,
  searchParams,
}: {
  params: Promise<{ siteId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  if (!checksPublicEnabled()) return notFound();
  const { siteId } = await params;
  // Read once for the layout and this page.
  const { session, user, site } = await openClient(siteId);
  if (!user) redirect(loginPath(`/agency/clients/${encodeURIComponent(siteId)}`));
  if (site === null) notFound();
  const now = new Date();
  const [{ d, viewer }, alerts] = await Promise.all([
    readAccount(session, site.accountId, site.seatId, now, { userId: user.id }),
    // Who is told of this client's alerts (issue #647), read beside the account's own records.
    agencyTodayOn(user.id) && site.tier === 'agency'
      ? readAlertContacts(session, site.accountId, siteId)
      : undefined,
  ]);
  const found = await viewerFor(session, user);
  const reader =
    found.kind === 'viewer'
      ? { accounts: found.viewer.accounts, actingIn: found.viewer.account.id }
      : {};

  const gate = agencyGate(d, viewer, reader);
  if (gate) {
    return (
      <LiveActions>
        <MatrixScreen data={gate} />
      </LiveActions>
    );
  }
  const page = agencyClientView(d, viewer, siteId, { ...reader, alerts });
  if (page === null) notFound();
  const { tier, account } = viewAt(d, viewer);
  // Today's monitoring status (issue #696), as on the site page: for a reader acting in this account.
  const monitoring =
    page.kind === 'client' && found.kind === 'viewer' && found.viewer.account.id === account.id
      ? await readMonitoringStatus(
          session,
          { userId: user.id, tier, timezone: account.timezone },
          d.sites.filter((s) => s.id === siteId),
          now,
        )
      : null;
  const notice = noticeLine(await searchParams, d.accounts[0]!.timezone);
  return (
    <LiveActions>
      {page.kind === 'client' ? (
        <ClientScreen data={page} notice={notice} monitoring={monitoring?.[0]} />
      ) : (
        <FirstCheckScreen data={page.first} notice={notice} />
      )}
    </LiveActions>
  );
}
