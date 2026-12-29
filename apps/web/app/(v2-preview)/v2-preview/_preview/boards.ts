/**
 * Issue #647's previews: the Today board, per-client routing, the reports list and a proof report,
 * each from its board fixture (`lib/v2/board-fixtures`) in Northwind Digital's frame, read by its
 * owner. The two states with nothing to list are drawn beside them.
 */
import {
  DECEMBER_PROOF,
  LISTED_REPORTS,
  PROOF_ZONE,
} from '../../../../lib/v2/board-fixtures/proof';
import { CLIENT_ROUTES } from '../../../../lib/v2/board-fixtures/routing';
import { TODAY_CLIENTS, TODAY_NOW, TODAY_ZONE } from '../../../../lib/v2/board-fixtures/today';
import { fixture } from '../../../../lib/v2/fixtures';
import type { ShellView } from '../../../../lib/v2/view/account-shell';
import { agencyTodayView } from '../../../../lib/v2/view/agency-today';
import { clientRoutingView, withDefaultChannel } from '../../../../lib/v2/view/client-routing';
import { integrationsView } from '../../../../lib/v2/view/integrations';
import {
  proofListView,
  proofReportsShell,
  proofReportView,
} from '../../../../lib/v2/view/proof-reports';
import { ACCOUNT_VIEWERS, DATASET } from './accounts';
import { agencyPreview } from './agency';

const northwind = () => [fixture(DATASET.withheld), ACCOUNT_VIEWERS.withheld()] as const;

/**
 * The owner's seat has saved Dark, which would win over the scheme a screenshot asks for (#541), so
 * these previews follow the system's theme.
 */
const inSystemTheme = (shell: ShellView): ShellView => ({ ...shell, theme: 'system' });

const reportsShell = () => inSystemTheme(proofReportsShell(...northwind(), 'owner'));

export const todayPreview = (clients = TODAY_CLIENTS) =>
  agencyTodayView(clients, inSystemTheme(agencyPreview('/v2-preview/screens/agency').shell), {
    now: TODAY_NOW,
    zone: TODAY_ZONE,
  });

export function routingPreview() {
  const data = withDefaultChannel(integrationsView(...northwind(), 'WXYZ', 'owner'));
  return {
    data: { ...data, shell: inSystemTheme(data.shell) },
    routing: clientRoutingView(CLIENT_ROUTES),
  };
}

export const proofListPreview = () =>
  proofListView(LISTED_REPORTS, DECEMBER_PROOF, reportsShell(), PROOF_ZONE);

export const proofListEmptyPreview = () => proofListView([], null, reportsShell(), PROOF_ZONE);

export const proofReportPreview = () => proofReportView(DECEMBER_PROOF, reportsShell());
