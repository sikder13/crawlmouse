/**
 * Settings › Integrations as data: one card per connection the account can make. Slack is the one
 * there is today; the page takes further cards without changing shape. `slackLast4` is what
 * `account_slack_last4` answers, null when none is set; the URL itself is never read here.
 */
import type { SeatRole } from '../account/profile';
import { SLACK_URL_MAX, SLACK_URL_PATTERN } from '../account/slack-address';
import type { SlackFailure } from '../account/slack-failure';
import {
  DEPLOY_HOOKS_COPY,
  INTEGRATIONS_COPY as COPY,
  KEPT_WEBHOOK_COPY,
  slackFailureReason,
  WEBHOOK_COPY,
} from '../copy/integrations';
import { SLACK_ADDRESS_REFUSED } from '../copy/settings-notices';
import { siteOrigin } from '../../site-url';
import { dayDate, dayDateTime, hourMinuteZoned } from '../format';
import { ALL_SHOWN, COMING_SOON, isSoon, type Features } from '../features';
import { primarySites, readerSeat, viewAt, type AccountDataset, type Viewer } from './account';
import { action, type ActionInput, type ActionView } from './account-actions';
import { accountShellView, type ShellView } from './account-shell';
import { routeAction } from './settings';

export interface IntegrationCardView {
  key: 'slack';
  title: string;
  body: string;
  status: { state: 'ok' | 'neutral' | 'bad'; label: string };
  /** The form that sets or replaces the connection; null where the tier has none. */
  connect: ActionView | null;
  /** The connect control's label where it is drawn disabled (the switch marks Slack coming). */
  disabled: string | null;
  disconnect: ActionView | null;
  /** Posts a fixed test message to the connected webhook. */
  test: ActionView | null;
  /** The way to a plan that has it: for the owner, who alone may change the plan. */
  upgrade: ActionView | null;
  help: { label: string; href: string } | null;
}

export interface IntegrationsView {
  shell: ShellView;
  title: string;
  line: string;
  cards: IntegrationCardView[];
}

const WEBHOOK_FIELD: ActionInput = {
  kind: 'text',
  name: 'slackWebhookUrl',
  type: 'url',
  ...COPY.field,
  required: true,
  autoComplete: 'off',
  rule: { max: SLACK_URL_MAX, pattern: SLACK_URL_PATTERN, says: SLACK_ADDRESS_REFUSED },
};

const disconnect = (): ActionView =>
  routeAction('accountAlertRules', COPY.disconnect, {}, { fields: { clearSlack: 'true' } });

function slackCard(
  entitled: boolean,
  last4: string | null,
  role: SeatRole,
  features: Features,
  failure: SlackFailure | null,
  zone: string,
): IntegrationCardView {
  const base = { key: 'slack' as const, title: COPY.slackTitle, disabled: null };
  // Marked coming: nothing to set, and a destination already stored can still be removed.
  if (isSoon(features, 'slack')) {
    return {
      ...base,
      body: last4 === null ? COPY.slackSoon : COPY.slackSoonStored(last4),
      status: { state: 'neutral', label: COMING_SOON },
      connect: null,
      disabled: COPY.connect,
      disconnect: last4 === null ? null : disconnect(),
      test: null,
      upgrade: null,
      help: null,
    };
  }
  if (!entitled) {
    const owner = role === 'owner';
    // A destination kept from a trial: alerts do not post to it on this tier, and will again on
    // a paid one, so the page says so and offers to remove it.
    const locked = owner ? COPY.slackLocked : COPY.slackLockedNotOwner;
    return {
      ...base,
      body: last4 === null ? locked : `${COPY.slackStored(last4)} ${locked}`,
      status: { state: 'neutral', label: COPY.onPro },
      connect: null,
      disconnect: last4 === null ? null : disconnect(),
      test: null,
      upgrade: owner ? action('plan', COPY.seePlans) : null,
      help: null,
    };
  }
  const form = (label: string): ActionView => ({
    ...routeAction('accountAlertRules', label),
    inputs: [WEBHOOK_FIELD],
  });
  if (last4 === null) {
    return {
      ...base,
      body: COPY.slackOff,
      status: { state: 'neutral', label: COPY.notConnected },
      connect: form(COPY.connect),
      disconnect: null,
      test: null,
      upgrade: null,
      help: COPY.help,
    };
  }
  // The last alert did not arrive: said in plain words, with no part of the address beside it.
  const failed = failure
    ? {
        body: COPY.slackFailed(
          `${dayDate(failure.at, zone)} ${hourMinuteZoned(failure.at, zone)}`,
          slackFailureReason(failure.code),
        ),
        status: { state: 'bad' as const, label: COPY.lastFailed },
      }
    : null;
  return {
    ...base,
    body: failed?.body ?? COPY.slackOn(last4),
    status: failed?.status ?? { state: 'ok', label: COPY.connected },
    connect: form(COPY.replace),
    disconnect: disconnect(),
    test: routeAction('accountAlertRules', COPY.test, {}, { fields: { testSlack: 'true' } }),
    upgrade: null,
    help: COPY.help,
  };
}

/** `role` is the reader's, as the page's own `member_role` read it: the rail and the plan link follow it. */
export function integrationsView(
  d: AccountDataset,
  viewer: Viewer,
  slackLast4: string | null,
  role: SeatRole,
  features: Features = ALL_SHOWN,
  /** The last alert to the current webhook, when it failed (`account/slack-failure.ts`). */
  slackFailure: SlackFailure | null = null,
): IntegrationsView {
  const v = viewAt(d, viewer);
  return {
    shell: accountShellView(v, 'Integrations', { role }),
    title: COPY.title,
    line: COPY.line,
    cards: [slackCard(v.gates.slack, slackLast4, role, features, slackFailure, v.account.timezone)],
  };
}

/**
 * The dataset with the account's Slack destination as its one integration, when one is set. No
 * table records a connection (`account/rows.ts` leaves the list empty): the destination is read
 * from `account_slack_last4`, and only whether it is set goes into the view.
 */
export function withSlackConnected(
  d: AccountDataset,
  accountId: string,
  set: boolean,
): AccountDataset {
  if (!set) return d;
  return {
    ...d,
    accounts: d.accounts.map((a) =>
      a.id === accountId
        ? { ...a, integrations: [{ kind: 'slack', connected: true, label: null }] }
        : a,
    ),
  };
}

// ── The outgoing webhook and the deploy hooks (issue #767) ───────────────────────────────────────

/** The account-wide webhook's row, as the caller's session may read it: no address, no Vault id. */
export interface StoredWebhook {
  url_host: string;
  url_last4: string;
  enabled: boolean;
  include_recovery: boolean;
  consecutive_failures: number;
  last_delivered_at: string | null;
  last_http_status: number | null;
}

/** A site's hook in force, as the caller's session may read it: neither its token nor the hash. */
export interface StoredHook {
  site_id: string;
  label: string | null;
  last_fired_at: string | null;
}

export interface WebhookView {
  body: string;
  status: { state: 'ok' | 'neutral' | 'bad'; label: string };
  /** What is stored; null with no webhook. */
  saved: { includeRecovery: boolean; enabled: boolean } | null;
  /** How the last message went; null with no webhook. */
  last: string | null;
}

/** A webhook kept from a paid plan, on Free. */
export interface KeptWebhookView {
  body: string;
}

export interface DeployHookRow {
  siteId: string;
  host: string;
  /** The address with its secret part as dots; null for a site with no hook. */
  masked: string | null;
  label: string | null;
  lastCall: string;
  called: boolean;
}

export interface DeployHooksView {
  body: string;
  count: string;
  rows: DeployHookRow[];
  /** Whether an address may be created or replaced; a kept one can be deleted on any plan. */
  mayCreate: boolean;
}

export interface ToolsView {
  /** Null for a seat that covers only some sites: the account's webhook carries every site's alerts. */
  webhook: WebhookView | null;
  /** The Free owner's webhook from an earlier paid plan; null with none, and on every paid plan. */
  kept: KeptWebhookView | null;
  hooks: DeployHooksView | null;
}

/** What the reader may have of these: which sites, and whether the account-wide webhook. */
export function toolsScope(d: AccountDataset, viewer: Viewer) {
  const v = viewAt(d, viewer);
  return {
    zone: v.account.timezone,
    wholeAccount: viewer.seatId == null || readerSeat(v)?.client_scope === 'all',
    // A staging site's hook is another thing, and has its place on its own site page.
    sites: primarySites(v)
      .map(({ id, host }) => ({ id, host }))
      .sort((a, b) => a.host.localeCompare(b.host)),
  };
}

export function webhookView(w: StoredWebhook | null, zone: string): WebhookView {
  const C = WEBHOOK_COPY;
  if (w === null) {
    const status = { state: 'neutral' as const, label: C.status.none };
    return { body: C.none, status, saved: null, last: null };
  }
  const failing = w.enabled && w.consecutive_failures > 0;
  const at = w.last_delivered_at;
  return {
    body: (w.enabled ? C.saved : C.off)(w.url_host, w.url_last4),
    status: !w.enabled
      ? { state: 'neutral', label: C.status.off }
      : failing
        ? { state: 'bad', label: C.status.failing }
        : { state: 'ok', label: C.status.on },
    saved: { includeRecovery: w.include_recovery, enabled: w.enabled },
    last: failing
      ? C.lastFailed(w.last_http_status)
      : at === null
        ? C.neverDelivered
        : C.lastDelivered(dayDateTime(at, zone)),
  };
}

export const keptWebhookView = (
  w: Pick<StoredWebhook, 'url_host' | 'url_last4'>,
): KeptWebhookView => ({ body: KEPT_WEBHOOK_COPY.body(w.url_host, w.url_last4) });

/**
 * The hooks of the reader's sites. On a plan without them (`mayCreate` false) only a site whose
 * address was kept is listed, to be deleted, and with none there is nothing to show.
 */
export function deployHooksView(
  sites: readonly { id: string; host: string }[],
  hooks: readonly StoredHook[],
  zone: string,
  mayCreate: boolean,
): DeployHooksView | null {
  const C = DEPLOY_HOOKS_COPY;
  const bySite = new Map(hooks.map((h) => [h.site_id, h]));
  const all = sites.map(({ id, host }): DeployHookRow => {
    const h = bySite.get(id);
    const at = h?.last_fired_at ?? null;
    return {
      siteId: id,
      host,
      masked: h ? `${siteOrigin()}/api/hooks/deploy/••••••••` : null,
      label: h?.label ?? null,
      lastCall: at === null ? C.never : dayDateTime(at, zone),
      called: at !== null,
    };
  });
  const kept = all.filter((r) => r.masked !== null);
  if (!mayCreate && kept.length === 0) return null;
  return {
    body: mayCreate ? C.body : C.onFree,
    count: C.count(kept.length, sites.length),
    rows: mayCreate ? all : kept,
    mayCreate,
  };
}
