/**
 * Issue #647's previews: the Today board, per-client routing, the reports list and a proof report,
 * each from its board fixture (`lib/fixtures/v2`) in Northwind Digital's frame, read by its
 * owner. The two states with nothing to list are drawn beside them.
 */
import { decemberProof, LISTED_REPORTS } from '../../../../lib/fixtures/v2/proof';
import { CLIENT_ROUTES, OPEN_ROUTE } from '../../../../lib/fixtures/v2/routing';
import { TODAY_CLIENTS, TODAY_NOW } from '../../../../lib/fixtures/v2/today';
import { fixture } from '../../../../lib/v2/fixtures';
import { viewAt } from '../../../../lib/v2/view/account';
import { todayShell, type ShellView } from '../../../../lib/v2/view/account-shell';
import { agencyTodayView } from '../../../../lib/v2/view/agency-today';
import {
  clientRouteFormView,
  clientRoutingView,
  withDefaultChannel,
} from '../../../../lib/v2/view/client-routing';
import {
  deployHooksView,
  integrationsView,
  toolsScope,
  webhookView,
} from '../../../../lib/v2/view/integrations';
import {
  proofListView,
  proofReportsShell,
  proofReportView,
} from '../../../../lib/v2/view/proof-reports';
import { ACCOUNT_VIEWERS, DATASET } from './accounts';
import { agencyPreview } from './agency';

const northwind = () => [fixture(DATASET.withheld), ACCOUNT_VIEWERS.withheld()] as const;
/** Its time zone, America/Indiana/Indianapolis: every time on these screens is on this clock. */
const zone = () => viewAt(...northwind()).account.timezone;

/**
 * The owner's seat has saved Dark, which would win over the scheme a screenshot asks for (#541), so
 * these previews follow the system's theme.
 */
const inSystemTheme = (shell: ShellView): ShellView => ({ ...shell, theme: 'system' });

const reportsShell = () => inSystemTheme(proofReportsShell(...northwind(), 'owner'));

export const todayPreview = (clients = TODAY_CLIENTS) =>
  agencyTodayView(
    clients,
    todayShell(
      inSystemTheme(
        agencyPreview(
          clients.length ? '/v2-preview/screens/agency' : '/v2-preview/screens/agency/no-client',
        ).shell,
      ),
    ),
    {
      now: TODAY_NOW,
      zone: zone(),
    },
  );

/** With `open`, the first client's form is open above the table. */
export function routingPreview(open = false) {
  const data = withDefaultChannel(integrationsView(...northwind(), 'WXYZ', 'owner'));
  return {
    data: { ...data, shell: inSystemTheme(data.shell) },
    routing: clientRoutingView(CLIENT_ROUTES, open ? clientRouteFormView(OPEN_ROUTE) : null),
  };
}

/** The same page with V2_WEBHOOKS_AND_DEPLOY_HOOKS on (issue #767): a webhook, and one client's hook. */
export function routingToolsPreview() {
  const { sites } = toolsScope(...northwind());
  return {
    ...routingPreview(),
    tools: {
      webhook: webhookView(
        {
          url_host: 'hooks.northwind.example',
          url_last4: 'erts',
          enabled: true,
          include_recovery: true,
          consecutive_failures: 0,
          last_delivered_at: '2026-11-01T19:48:00Z',
          last_http_status: 200,
        },
        zone(),
      ),
      kept: null,
      hooks: deployHooksView(
        sites,
        [{ site_id: sites[0]!.id, label: null, last_fired_at: '2026-11-01T19:12:00Z' }],
        zone(),
        true,
      ),
    },
  };
}

export const proofListPreview = () =>
  proofListView(LISTED_REPORTS, decemberProof(zone()), reportsShell(), zone());

export const proofListEmptyPreview = () => proofListView([], null, reportsShell(), zone());

export const proofReportPreview = () => proofReportView(decemberProof(zone()), reportsShell());
