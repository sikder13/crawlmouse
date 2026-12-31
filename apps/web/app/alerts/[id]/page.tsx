import '../../../styles/v2/tokens.css';
import type { Metadata, Route } from 'next';
import { notFound, redirect } from 'next/navigation';
import { AccountStateScreen } from '@/components/v2/screens/account/AccountStateScreen';
import { LiveActions } from '@/components/v2/screens/account/LiveActions';
import { IncidentConfirm } from '@/components/v2/screens/alerts/IncidentConfirm';
import { IncidentScreen } from '@/components/v2/screens/alerts/IncidentScreen';
import {
  confirmParam,
  incidentLoginPath,
  pendingConfirm,
} from '@/components/v2/screens/alerts/incident-confirm';
import { checksPublicEnabled } from '@/lib/auth/flags';
import { loginPath } from '@/lib/auth/login-path';
import { supabaseServer } from '@/lib/supabase/server';
import { readAccount } from '@/lib/v2/account/pages';
import { isId } from '@/lib/v2/account/route';
import { INCIDENTS_COPY } from '@/lib/v2/copy/incidents';
import { boardFor } from '@/lib/fixtures/v2/monitoring-board';
import { readIncidentHistory } from '@/lib/v2/monitor/incident-history';
import { incidentPageServed, openStoredIncident } from '@/lib/v2/monitor/incident-page';
import { incidentWorkspacePath } from '@/lib/v2/monitor/incident-workspace';
import { incidentSwitches } from '@/lib/v2/sprint-flags';
import { withSwitcher } from '@/lib/v2/view/account-shell';
import { incidentView } from '@/lib/v2/view/incidents';
import { storedIncidentView } from '@/lib/v2/view/stored-incident';

export const dynamic = 'force-dynamic';

// A signed-in page: never a search result.
export const metadata: Metadata = {
  title: 'Incident',
  robots: { index: false, follow: false },
  alternates: { canonical: null },
};

/**
 * One incident, for a signed-in member of the account they act in. A 404 while V2_CHECKS_PUBLIC is
 * off, and where V2_MONITORING_UI is off for the caller.
 *
 * With V2_MONITORING_ENGINE and V2_INCIDENT_ALERTS on for the caller it is the stored incident (issue
 * #717), and a 404 for one that is not theirs to open. One of another of their accounts is opened there,
 * once `workspace/route.ts` has switched to it (issue #803). `?confirm=` shows the answer it names ready to
 * confirm (issue #721), and who was told is listed with the incident's own times (issue #726). Opening the page writes nothing, whatever it says: only a press there posts, to
 * the incident's state route. Otherwise it is an incident of the boards' fixture (issue #646), only the
 * shell is the account's, and the page says so.
 */
export default async function IncidentPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  if (!checksPublicEnabled()) return notFound();
  if (!(await incidentPageServed())) return notFound();
  const { id } = await params;
  const { result: r, stored, switchTo } = await openStoredIncident(id);
  // A page cannot set the switcher's cookie, so the route beside it does and comes back (issue #803).
  if (switchTo !== null)
    redirect(incidentWorkspacePath(id, confirmParam((await searchParams)?.confirm)) as Route);
  if (r.kind === 'signed_out') {
    // An incident email's link comes back with the action it asks to confirm.
    const linked = incidentSwitches(process.env) !== 'off' && isId(id);
    redirect(
      linked
        ? incidentLoginPath(id, (await searchParams)?.confirm)
        : loginPath(`/alerts/${encodeURIComponent(id)}`),
    );
  }
  if (r.kind !== 'viewer') return <AccountStateScreen state={r.kind} />;
  if (stored === null) return notFound();
  const { account, seat, accounts, userId } = r.viewer;
  const session = await supabaseServer();
  // Who was told is read only of an incident already opened for this caller.
  const [{ d, viewer }, history] = await Promise.all([
    readAccount(session, account.id, seat.id, new Date(), { userId }),
    stored && readIncidentHistory(session, stored),
  ]);
  if (stored !== undefined) {
    const word = (await searchParams)?.confirm;
    const action = pendingConfirm(stored.incident, word);
    return (
      <LiveActions>
        <IncidentScreen
          data={withSwitcher(
            storedIncidentView(d, viewer, { ...stored, history }),
            accounts,
            account.id,
          )}
          // On a confirmation link it is there with nothing to ask too, which draws nothing, so that
          // what it said of a saved answer outlives the refresh that follows (issue #783).
          confirm={
            confirmParam(word) === null ? null : (
              <IncidentConfirm incidentId={stored.incident.id} action={action} />
            )
          }
          asking={action !== null}
        />
      </LiveActions>
    );
  }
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
