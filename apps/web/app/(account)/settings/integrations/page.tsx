import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { IntegrationsScreen } from '@/components/v2/screens/integrations/IntegrationsScreen';
import { LiveActions } from '@/components/v2/screens/account/LiveActions';
import { checksPublicEnabled } from '@/lib/auth/flags';
import { shownFeatures } from '@/lib/feature-switch';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { supabaseServer } from '@/lib/supabase/server';
import { supabaseAlertRulePorts } from '@/lib/v2/account/alert-rules';
import { slackFailureForPage } from '@/lib/v2/account/slack-failure';
import { readClientRoutes, type ClientRouteRecord } from '@/lib/v2/agency/client-routes';
import { mailPepper } from '@/lib/v2/mail/address-hash';
import { readSettingsPage } from '@/lib/v2/account/settings-pages';
import { settingsNotice } from '@/lib/v2/copy/settings-notices';
import { agencyTodayOn } from '@/lib/v2/screen-flags';
import { withSwitcher } from '@/lib/v2/view/account-shell';
import {
  clientRouteFormView,
  clientRouteOf,
  clientRoutingView,
  withDefaultChannel,
} from '@/lib/v2/view/client-routing';
import { integrationsView } from '@/lib/v2/view/integrations';
import { loginPath } from '@/lib/auth/login-path';

// Not indexed, not in the sitemap and rendered per request: the (account) layout says so for
// every page in the group.
export const metadata: Metadata = { title: 'Integrations' };

/**
 * Settings › Integrations: the account's Slack destination, for the roles that may edit it (the
 * owner or an account manager, as `PUT /api/alert-rules` requires). A developer gets a 404, as on
 * Settings, and so does everyone while V2_CHECKS_PUBLIC is off. The role is read through the
 * caller's own session before the service-role read of the webhook's last four characters.
 *
 * With V2_AGENCY_TODAY on, an agency also sees where each client's alerts go (issue #647), read
 * through the caller's session, and one client's form at `?client=<site id>`; the Slack card is then
 * its default channel.
 */
export default async function IntegrationsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  if (!checksPublicEnabled()) return notFound();
  const page = await readSettingsPage();
  if (page.kind === 'signed_out') redirect(loginPath('/settings/integrations'));
  if (page.kind === 'none') notFound();
  if (page.role !== 'owner' && page.role !== 'account_manager') notFound();
  const { accountId } = page.viewer;
  // The clients' routes need nothing from the Slack reads, so they are read beside them. They are
  // awaited last, so a failure of theirs is thrown only when nothing before it failed; the handler
  // here keeps it from being an unhandled rejection when something did.
  const routes =
    agencyTodayOn(page.userId) && page.tier === 'agency' ? clientRoutesOf(accountId) : null;
  routes?.catch(() => {});
  const last4 = await supabaseAlertRulePorts(supabaseAdmin()).slackLast4(accountId);
  // The last alert to that webhook, if it failed: read on the server, its address never sent on.
  // A failed read costs that line alone (slackFailureForPage).
  const failure =
    last4 === null
      ? null
      : await slackFailureForPage(supabaseAdmin(), accountId, mailPepper(), new Date());
  const data = withSwitcher(
    integrationsView(page.d, page.viewer, last4, page.role, shownFeatures(), failure),
    page.accounts,
    accountId,
  );
  const query = await searchParams;
  const routing = routes ? routingOf(await routes, query.client) : null;
  return (
    <LiveActions>
      <IntegrationsScreen
        notice={settingsNotice(query, 'integrations')}
        data={routing ? withDefaultChannel(data) : data}
        routing={routing}
      />
    </LiveActions>
  );
}

/** The routes the caller's seat covers, read through their own session. */
async function clientRoutesOf(accountId: string): Promise<ClientRouteRecord[]> {
  return readClientRoutes(await supabaseServer(), accountId);
}

/** Those routes as the page draws them, with the form of the one `client` names open. */
function routingOf(records: ClientRouteRecord[], client: string | string[] | undefined) {
  const open = records.find((r) => r.siteId === client);
  return clientRoutingView(records.map(clientRouteOf), open ? clientRouteFormView(open) : null);
}
