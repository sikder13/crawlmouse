import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { z } from 'zod';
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
import { onForUser, webhooksAndDeployHooks } from '@/lib/v2/sprint-flags';
import { withSwitcher } from '@/lib/v2/view/account-shell';
import {
  clientRouteFormView,
  clientRouteOf,
  clientRoutingView,
  withDefaultChannel,
} from '@/lib/v2/view/client-routing';
import {
  deployHooksView,
  integrationsView,
  keptWebhookView,
  toolsScope,
  webhookView,
  type StoredHook,
  type StoredWebhook,
  type ToolsView,
} from '@/lib/v2/view/integrations';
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
 *
 * With V2_WEBHOOKS_AND_DEPLOY_HOOKS on for the reader, the account's outgoing webhook and its sites'
 * deploy hooks are shown too (issue #767), each read through the caller's session (`toolsOf`).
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
  const extra = onForUser(webhooksAndDeployHooks(), page.userId) ? toolsOf(page) : null;
  extra?.catch(() => {});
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
  const tools = await extra;
  return (
    <LiveActions>
      <IntegrationsScreen
        notice={settingsNotice(query, 'integrations')}
        data={routing ? withDefaultChannel(data) : data}
        routing={routing}
        tools={tools}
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

const WebhookRow = z.object({
  url_host: z.string(),
  url_last4: z.string(),
  enabled: z.boolean(),
  include_recovery: z.boolean(),
  consecutive_failures: z.number(),
  last_delivered_at: z.string().nullable(),
  last_http_status: z.number().nullable(),
}) satisfies z.ZodType<StoredWebhook>;
const HookRow = z.object({
  site_id: z.string(),
  label: z.string().nullable(),
  last_fired_at: z.string().nullable(),
}) satisfies z.ZodType<StoredHook>;

/**
 * The webhook and the deploy hooks as the two settings routes allow them. The account-wide webhook
 * is for a paid plan and a seat that covers every site; one kept from a paid plan is read for a Free
 * account's owner too, who can remove it. A hook is created on a paid plan, and one kept from a paid
 * plan can still be deleted on Free. Row security decides each read, and its column grants
 * leave out the Vault ids and `token_hash`; the two reads go together.
 */
async function toolsOf(
  page: Extract<Awaited<ReturnType<typeof readSettingsPage>>, { kind: 'account' }>,
): Promise<ToolsView> {
  const session = await supabaseServer();
  const paid = page.tier !== 'free';
  const { sites, wholeAccount, zone } = toolsScope(page.d, page.viewer);
  const reads = wholeAccount && (paid || page.role === 'owner');
  const [webhook, hooks] = await Promise.all([
    reads ? storedWebhook(session, page.viewer.accountId) : undefined,
    sites.length ? storedHooks(session, sites) : [],
  ]);
  return {
    webhook: paid && webhook !== undefined ? webhookView(webhook, zone) : null,
    kept: !paid && webhook ? keptWebhookView(webhook) : null,
    hooks: deployHooksView(sites, hooks, zone, paid),
  };
}

type Session = Awaited<ReturnType<typeof supabaseServer>>;

async function storedWebhook(session: Session, accountId: string): Promise<StoredWebhook | null> {
  const { data, error } = await session
    .from('webhook_destinations')
    .select(Object.keys(WebhookRow.shape).join(', '))
    .eq('account_id', accountId)
    .is('site_id', null)
    .maybeSingle();
  if (error) throw new Error(`integrations page: webhook read failed: ${error.code}`);
  return data === null ? null : WebhookRow.parse(data);
}

async function storedHooks(
  session: Session,
  sites: readonly { id: string }[],
): Promise<StoredHook[]> {
  const { data, error } = await session
    .from('deploy_hooks')
    .select(Object.keys(HookRow.shape).join(', '))
    .in(
      'site_id',
      sites.map((s) => s.id),
    )
    .is('revoked_at', null);
  if (error) throw new Error(`integrations page: deploy hooks read failed: ${error.code}`);
  return z.array(HookRow).parse(data);
}
