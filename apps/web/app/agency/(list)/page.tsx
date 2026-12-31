import '../../../styles/v2/tokens.css';
import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { AccountStateScreen } from '@/components/v2/screens/account/AccountStateScreen';
import { LiveActions } from '@/components/v2/screens/account/LiveActions';
import { MatrixScreen } from '@/components/v2/screens/agency/MatrixScreen';
import { TodayBoard } from '@/components/v2/screens/agency/TodayBoard';
import { checksPublicEnabled } from '@/lib/auth/flags';
import { billingV2Enabled } from '@/lib/billing/flags';
import { supabaseServer } from '@/lib/supabase/server';
import { readMonitoringStatus } from '@/lib/v2/account/monitoring-status';
import { readAccount } from '@/lib/v2/account/pages';
import { loadViewer, type AccountViewer } from '@/lib/v2/account/viewer';
import { TODAY_COPY } from '@/lib/v2/copy/agency-today';
import { noticeLine } from '@/lib/v2/copy/notices';
import { readTodayClients } from '@/lib/v2/monitor/today-store';
import { agencyTodayOn, incidentsOnFor, looksRunFor, manualLooksFor } from '@/lib/v2/screen-flags';
import { monitoringUiOn } from '@/lib/v2/sprint-switch';
import { todayShell } from '@/lib/v2/view/account-shell';
import { agencyHomeView } from '@/lib/v2/view/agency-matrix';
import { agencyTodayView } from '@/lib/v2/view/agency-today';
import { loginPath } from '@/lib/auth/login-path';

export const dynamic = 'force-dynamic';

type Query = Record<string, string | string[] | undefined>;

/**
 * Whether the page is the Today board for this caller: an agency with V2_AGENCY_TODAY on, unless the
 * address asks for the matrix or carries a refused form's notice, which the matrix shows.
 */
const showsToday = ({ userId, tier, account }: AccountViewer, query: Query): boolean =>
  agencyTodayOn(userId) &&
  tier === 'agency' &&
  query.view !== 'clients' &&
  noticeLine(query, account.timezone, tier) === null;

/** Titled as its top bar is: Today on the board, else Clients. The viewer is read once per request. */
export async function generateMetadata({
  searchParams,
}: {
  searchParams: Promise<Query>;
}): Promise<Metadata> {
  const r = checksPublicEnabled() ? await loadViewer() : null;
  const today = r?.kind === 'viewer' && showsToday(r.viewer, await searchParams);
  return {
    title: today ? TODAY_COPY.page : 'Clients',
    // A signed-in page: never a search result.
    robots: { index: false, follow: false },
    alternates: { canonical: null },
  };
}

/**
 * The client matrix (CC-31 D5), for the account the caller acts in. A 404 while V2_CHECKS_PUBLIC is
 * off; the sign-in page for a caller who is not signed in. On an account below Agency the page is
 * the gate, and for a caller acting in an account that is not an agency while holding a seat on
 * one, the switch to it (docs/specs/v2/31-agency.md §8). The records are read for the caller's own
 * seat, so a seat that covers some clients lists those and no others.
 *
 * With V2_AGENCY_TODAY on, an agency sees the Today board here (issue #647): the same clients, with what
 * their looks, changes and incidents say, read through the caller's own session. The matrix stays at `?view=clients`, and answers a form refused on it, whose notice it shows.
 */
export default async function AgencyPage({ searchParams }: { searchParams: Promise<Query> }) {
  if (!checksPublicEnabled()) return notFound();
  const r = await loadViewer();
  if (r.kind === 'signed_out') redirect(loginPath('/agency'));
  if (r.kind !== 'viewer') return <AccountStateScreen state={r.kind} />;
  const { account, seat, accounts, tier, userId } = r.viewer;
  const sb = await supabaseServer();
  const now = new Date();
  const { d, viewer } = await readAccount(sb, account.id, seat.id, now, { userId });
  const [sent, monitoring] = await Promise.all([
    // Whether a client report was sent: the caller's own read, of the clients their seat covers. The
    // matrix shows "Send the first report" to a seat that covers every client and to no other.
    sb
      .from('reports')
      .select('id')
      .eq('account_id', account.id)
      .eq('kind', 'client_report')
      .eq('status', 'sent')
      .limit(1),
    // Today's monitoring status of the clients (issue #696). Below Agency the page is the gate.
    tier === 'agency'
      ? readMonitoringStatus(sb, { userId, tier, timezone: account.timezone }, d.sites, now)
      : null,
  ]);
  if (sent.error) throw new Error(`reports read failed: ${sent.error.message}`);
  const home = agencyHomeView(d, viewer, {
    accounts,
    billing: billingV2Enabled(),
    reportSent: (sent.data ?? []).length > 0,
    // The same read the status card shows: an open incident outranks what the audits compared.
    openIncidents: new Map(monitoring?.map((m) => [m.siteId, m.openIncidents])),
  });
  const query = await searchParams;
  const notice = noticeLine(query, account.timezone, tier);
  if (home.kind === 'matrix' && showsToday(r.viewer, query)) {
    const clients = await readTodayClients(sb, d, account.id, {
      now,
      looksRun: looksRunFor(r.viewer.userId),
      incidents: incidentsOnFor(r.viewer.userId),
      incidentPages: monitoringUiOn(r.viewer.userId),
      userId: r.viewer.userId,
      manualLooks: manualLooksFor(r.viewer),
    });
    return (
      <LiveActions>
        <TodayBoard
          data={agencyTodayView(clients, todayShell(home.shell), {
            now: now.toISOString(),
            zone: account.timezone,
          })}
        />
      </LiveActions>
    );
  }
  return (
    <LiveActions>
      <MatrixScreen
        data={home}
        // The form a plan's limit refuses here is the add-client form: its notice names the limit.
        notice={notice}
        monitoring={monitoring}
      />
    </LiveActions>
  );
}
