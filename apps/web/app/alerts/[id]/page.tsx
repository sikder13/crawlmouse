import '../../../styles/v2/tokens.css';
import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { AccountStateScreen } from '@/components/v2/screens/account/AccountStateScreen';
import { LiveActions } from '@/components/v2/screens/account/LiveActions';
import { IncidentScreen } from '@/components/v2/screens/alerts/IncidentScreen';
import { checksPublicEnabled, monitoringUiEnabled } from '@/lib/auth/flags';
import { loginPath } from '@/lib/auth/login-path';
import { supabaseServer } from '@/lib/supabase/server';
import { readAccount } from '@/lib/v2/account/pages';
import { loadViewer } from '@/lib/v2/account/viewer';
import { INCIDENTS_COPY } from '@/lib/v2/copy/incidents';
import { boardFor } from '@/lib/fixtures/v2/monitoring-board';
import { withSwitcher } from '@/lib/v2/view/account-shell';
import { incidentView } from '@/lib/v2/view/incidents';

export const dynamic = 'force-dynamic';

// A signed-in page: never a search result.
export const metadata: Metadata = {
  title: 'Incident',
  robots: { index: false, follow: false },
  alternates: { canonical: null },
};

/**
 * One incident of the Alerts list (issue #646), for any signed-in member of the account they act in.
 * A 404 while V2_CHECKS_PUBLIC or V2_MONITORING_UI is off, and for an id the list does not hold. Only the shell is the account's: the incident is the boards' fixture, and the page says so.
 */
export default async function IncidentPage({ params }: { params: Promise<{ id: string }> }) {
  if (!checksPublicEnabled()) return notFound();
  if (!monitoringUiEnabled()) return notFound();
  const { id } = await params;
  const r = await loadViewer();
  if (r.kind === 'signed_out') redirect(loginPath(`/alerts/${encodeURIComponent(id)}`));
  if (r.kind !== 'viewer') return <AccountStateScreen state={r.kind} />;
  const { account, seat, accounts, userId } = r.viewer;
  const { d, viewer } = await readAccount(await supabaseServer(), account.id, seat.id, new Date(), {
    userId,
  });
  const { records, shell } = boardFor(d, viewer);
  const data = incidentView(records, shell, id);
  if (data === null) return notFound();
  return (
    <LiveActions>
      <IncidentScreen
        data={withSwitcher(data, accounts, account.id)}
        notice={{ tone: 'ok', text: INCIDENTS_COPY.sample }}
      />
    </LiveActions>
  );
}
