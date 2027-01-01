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
import { agencyHomeView } from '../../../../lib/v2/view/agency-matrix';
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
import { proofFileView } from '../../../../lib/v2/view/proof-file';
import { shareUrl } from '../../../../lib/v2/reports/share';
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

/** The board of the same agency as the fixture has it: its last payment failed. */
export const todayPastDuePreview = () => {
  const board = todayPreview();
  const { standing } = agencyHomeView(...northwind()).shell;
  return { ...board, shell: { ...board.shell, standing } };
};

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

/** What a proof report's page offers of its PDF: none made yet, one made, and a link to it just made. */
export type ProofFileState = 'make' | 'made' | 'shared';

/**
 * The December report with its PDF's card. The PDF is a stand-in row over Northwind's latest finished
 * check: no fixture holds a stored proof report, whose kind the contract does not name. The account is
 * read on Agency, as before its failed invoice, since making a file needs the plan.
 */
export function proofReportFilePreview(state: ProofFileState) {
  const [d, viewer] = northwind();
  const account = d.accounts.find((a) => a.id === viewer.accountId)!;
  const check = d.checks
    .filter(
      (c) =>
        c.status === 'finished' &&
        d.sites.some((s) => s.id === c.site_id && s.account_id === account.id),
    )
    .at(-1)!;
  const site = d.sites.find((s) => s.id === check.site_id)!;
  const id = '60000000-0000-4000-8000-0000000000f1';
  const files = {
    ...d,
    proofFiles:
      state === 'make'
        ? []
        : [
            {
              ...d.reports.find((r) => r.kind === 'raw_export')!,
              id,
              kind: 'proof_report' as const,
              format: 'pdf' as const,
              account_id: account.id,
              site_id: site.id,
              covers_check_ids: [check.id],
              created_at: '2026-12-28T13:00:00Z',
              byte_count: 28672,
              share_expires_at: state === 'shared' ? '2027-01-27T13:05:00Z' : null,
            },
          ],
  };
  const file = proofFileView(
    files,
    {
      ...viewer,
      now: '2026-12-28T13:05:00Z',
      account: {
        ...account,
        state: 'agency',
        state_history: account.state_history.filter((h) => h.state !== 'past_due'),
      },
    },
    { site, month: '2026-12', checks: [check] },
    {
      role: 'owner',
      madeLink:
        state === 'shared'
          ? { reportId: id, url: shareUrl('https://crawlmouse.com', 'EXAMPLE-LINK-NOT-REAL0') }
          : null,
    },
  );
  return proofReportView(decemberProof(zone()), reportsShell(), file);
}
