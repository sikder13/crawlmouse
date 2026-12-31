import '../../../styles/v2/tokens.css';
import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { AccountStateScreen } from '@/components/v2/screens/account/AccountStateScreen';
import { LiveActions } from '@/components/v2/screens/account/LiveActions';
import { AlertsFreePlan } from '@/components/v2/screens/alerts/AlertsFreePlan';
import { AlertsScreen } from '@/components/v2/screens/alerts/AlertsScreen';
import { AlertsTabs } from '@/components/v2/screens/alerts/AlertsTabs';
import { checksPublicEnabled } from '@/lib/auth/flags';
import { shownFeatures } from '@/lib/feature-switch';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { seedDefaultAlertRules } from '@/lib/v2/monitor/alert-defaults';
import { LIST_MAX, MESSAGES_MAX, readStoredIncidents } from '@/lib/v2/monitor/incident-list';
import { incidentsOpenTo } from '@/lib/v2/monitor/incident-state-switch';
import { readStoredRules } from '@/lib/v2/monitor/rules-list';
import { maskAddresses, readSentLog, SENT_MAX } from '@/lib/v2/monitor/sent-list';
import { supabaseServer } from '@/lib/supabase/server';
import { supabaseAlertRulePorts } from '@/lib/v2/account/alert-rules';
import { readAccount } from '@/lib/v2/account/pages';
import { loadViewer } from '@/lib/v2/account/viewer';
import { INCIDENTS_COPY } from '@/lib/v2/copy/incidents';
import { settingsNotice } from '@/lib/v2/copy/settings-notices';
import { boardFor } from '@/lib/fixtures/v2/monitoring-board';
import { monitoringUiOn } from '@/lib/v2/sprint-switch';
import { withSwitcher } from '@/lib/v2/view/account-shell';
import { readSites } from '@/lib/v2/account/timeline-read';
import { slackFailureForPage } from '@/lib/v2/account/slack-failure';
import { mailPepper } from '@/lib/v2/mail/address-hash';
import { alertsView } from '@/lib/v2/view/alerts';
import { freePlanActions } from '@/lib/v2/view/free-plan';
import { alertsTabView, tabOf } from '@/lib/v2/view/incidents';
import { withSlackConnected } from '@/lib/v2/view/integrations';
import { storedAlertsView } from '@/lib/v2/view/stored-alerts';
import { storedRulesView, withMaskedShell } from '@/lib/v2/view/stored-rules';
import { storedSentView } from '@/lib/v2/view/stored-sent';
import { sitesFrame } from '@/lib/v2/view/timeline-screen';
import { loginPath } from '@/lib/auth/login-path';

export const dynamic = 'force-dynamic';

// A signed-in page: never a search result.
export const metadata: Metadata = {
  title: 'Alerts',
  robots: { index: false, follow: false },
  alternates: { canonical: null },
};

/**
 * Alerts (CC-28 D8, spec 27 `accountAlertRules`): what was sent, where alerts go and the account's
 * rules, from the account's own records, for any signed-in member of the account they act in. The
 * fired list is the account's changes whose `notified` alertFn wrote. A 404 while V2_CHECKS_PUBLIC is
 * off; the sign-in page for a caller who is not signed in. `?error=<code>` is the line for a form
 * `PUT /api/alert-rules` refused, read as Settings reads it.
 *
 * Whether Slack is set is read from the account's Slack destination (`account_slack_last4`), which
 * the dataset's `integrations` does not carry: the row says connected, with no channel name, since
 * only the URL's last four characters are kept.
 *
 * With V2_MONITORING_UI on for the caller (issue #646) it is the incidents, the rules or the sent log instead, by
 * `?tab=`. With V2_MONITORING_ENGINE and V2_INCIDENT_ALERTS on for the caller too, the incidents are the
 * stored ones of the sites their seat covers (issue #740), the sent log is the stored messages of those
 * sites (issue #747), and the rules are the stored rules and who they reach (issue #757), read without
 * seeding any; a read that fails is the error page. The rules name the webhooks alerts go to where
 * V2_WEBHOOKS_AND_DEPLOY_HOOKS is on for the caller. Free is not watched and is sent no incident, so
 * with those switches on it reads what Pro sends in place of the tabs, whatever `?tab=` says, and of its
 * records only the sites are read, for the menu.
 */
export default async function AlertsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  if (!checksPublicEnabled()) return notFound();
  const r = await loadViewer();
  if (r.kind === 'signed_out') redirect(loginPath('/alerts'));
  if (r.kind !== 'viewer') return <AccountStateScreen state={r.kind} />;
  const { userId, account, seat, tier, accounts } = r.viewer;
  if (monitoringUiOn(userId)) {
    const tab = tabOf((await searchParams).tab);
    const session = await supabaseServer();
    const now = new Date();
    if (incidentsOpenTo(process.env, userId)) {
      if (tier === 'free') {
        const sites = await readSites(session, account.id);
        return (
          <LiveActions>
            <AlertsFreePlan
              shell={sitesFrame(r.viewer, sites, 'Alerts')}
              actions={freePlanActions(r.viewer)}
            />
          </LiveActions>
        );
      }
      const deps = { session, admin: supabaseAdmin(), env: process.env, now };
      const who = { userId, accountId: account.id, timezone: account.timezone };
      const [{ d, viewer }, stored] = await Promise.all([
        readAccount(session, account.id, seat.id, now, { userId }),
        tab === 'sent'
          ? readSentLog(deps, who).then((list) => list && { tab, list })
          : tab === 'rules'
            ? readStoredRules(deps, { ...who, seatId: seat.id, tier }).then(
                (list) => list && { tab, list },
              )
            : readStoredIncidents(deps, who).then((list) => list && { tab, list }),
      ]);
      // As one incident's page answers when the switches are not on for the account.
      if (stored === null) return notFound();
      const data = withSwitcher(
        stored.tab === 'sent'
          ? storedSentView(d, viewer, stored.list, SENT_MAX)
          : stored.tab === 'rules'
            ? storedRulesView(d, viewer, stored.list)
            : storedAlertsView(d, viewer, stored.list, {
                incidents: LIST_MAX,
                messages: MESSAGES_MAX,
              }),
        accounts,
        account.id,
      );
      return (
        <LiveActions>
          {/* The rules name people by address, so no address but the reader's own is whole there. */}
          <AlertsTabs data={stored.tab === 'rules' ? withMaskedShell(data, maskAddresses) : data} />
        </LiveActions>
      );
    }
    // Only the shell is the account's: the tabs are the boards' fixture, and the page says so.
    const read = await readAccount(session, account.id, seat.id, now, { userId });
    const { records, shell } = boardFor(read.d, read.viewer);
    return (
      <LiveActions>
        <AlertsTabs
          data={withSwitcher(alertsTabView(records, shell, tab), accounts, account.id)}
          notice={{ tone: 'ok', text: INCIDENTS_COPY.sample }}
        />
      </LiveActions>
    );
  }
  // The account's default rules exist before the page reads them (Q13).
  await seedDefaultAlertRules(supabaseAdmin(), account.id);
  // The page says which sent problems are still open, so every fix a change names is read.
  const { d, viewer } = await readAccount(await supabaseServer(), account.id, seat.id, new Date(), {
    everyChange: true,
    userId,
  });
  const last4 = await supabaseAlertRulePorts(supabaseAdmin()).slackLast4(account.id);
  // The last alert to that webhook, if it failed: read on the server, its address never sent on.
  // A failed read costs that line alone (slackFailureForPage).
  const failure =
    last4 === null
      ? null
      : await slackFailureForPage(supabaseAdmin(), account.id, mailPepper(), new Date());
  return (
    <LiveActions>
      <AlertsScreen
        data={withSwitcher(
          alertsView(
            withSlackConnected(d, account.id, last4 !== null),
            viewer,
            shownFeatures(),
            failure,
          ),
          accounts,
          account.id,
        )}
        notice={settingsNotice(await searchParams, 'alerts')}
      />
    </LiveActions>
  );
}
