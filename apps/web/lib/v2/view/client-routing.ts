/**
 * Where each client's alerts go, as data (issue #647): Settings › Integrations of an agency. Pure
 * over `ClientRoute` rows: the account's own (`clientRouteOf`), or a preview's from
 * `lib/fixtures/v2/routing.ts`. A row's control opens that client's form (`clientRouteFormView`).
 */
import type { ClientRouteRecord } from '../agency/client-routes';
import { ROUTING_COPY as COPY } from '../copy/client-routing';
import { COMING_SOON } from '../features';
import { capitalise, count, plural } from '../words';
import type { HeadlineAction } from './dashboard-pro';
import type { IntegrationsView } from './integrations';

export interface ClientRoute {
  id: string;
  host: string;
  /** The client's own Slack channel; null where its alerts go to the agency's. */
  slack: string | null;
  /** The host its webhook posts to: never the address, which is a secret. */
  webhook: string | null;
  /** The person at the client who is told; null where nobody is. */
  contact: string | null;
  /** Saved, with its client alerts off: its alerts go to the agency's channel. */
  off?: boolean;
}

export interface ClientRouteRowView {
  key: string;
  host: string;
  slack: { text: string; own: boolean };
  webhook: { text: string; own: boolean };
  contact: { text: string; own: boolean };
  action: string;
  /** Integrations with this client's form open. */
  href: string;
  /** The first client not set up: where the page's button goes. */
  first: boolean;
}

export interface ClientRoutingView {
  headline: {
    situation: string;
    meta: string;
    title: string;
    lead: string;
    actions: HeadlineAction[];
    evidence: null;
  };
  table: { title: string; note: string; rows: ClientRouteRowView[] };
  /** The client's form that is open, or null. */
  form: ClientRouteFormView | null;
  coming: { title: string; label: string; body: string };
}

export interface ClientRouteFormView {
  title: string;
  action: string;
  close: string;
  enabled: boolean;
  contacts: string;
  slackHint: string;
  slackLabel: string;
  hasSlack: boolean;
  webhookHint: string;
  hasWebhook: boolean;
}

/** The id of the first client left to set up. */
export const FIRST_LEFT_ANCHOR = 'client-to-set-up';

/** The id of the open form; `app/api/sites/[id]/alert-route` sends a refused form back to it. */
export const ROUTE_FORM_ANCHOR = 'client-route';

const PAGE = '/settings/integrations';

/** Integrations with one client's form open. */
export const clientRouteHref = (siteId: string): string =>
  `${PAGE}?client=${encodeURIComponent(siteId)}#${ROUTE_FORM_ANCHOR}`;

/** A stored route as its row. */
export function clientRouteOf({ siteId, host, route }: ClientRouteRecord): ClientRoute {
  const contacts = route?.contacts ?? [];
  const more = contacts.length - 1;
  return {
    id: siteId,
    host,
    slack: route?.slackLast4 ? (route.slackLabel ?? `ends ${route.slackLast4}`) : null,
    webhook: route?.webhookHost ?? null,
    contact:
      contacts.length === 0 ? null : more ? `${contacts[0]} and ${count(more)} more` : contacts[0]!,
    off: route !== null && !route.enabled,
  };
}

/** One client's form, holding what is stored for it; never an address. */
export function clientRouteFormView({
  siteId,
  host,
  route,
}: ClientRouteRecord): ClientRouteFormView {
  const F = COPY.form;
  return {
    title: F.title(host),
    action: `/api/sites/${siteId}/alert-route`,
    close: PAGE,
    enabled: route?.enabled ?? false,
    contacts: (route?.contacts ?? []).join(', '),
    slackHint: route?.slackLast4 ? F.slackSet(route.slackLast4) : F.slackNone,
    slackLabel: route?.slackLabel ?? '',
    hasSlack: route?.slackLast4 != null,
    webhookHint: route?.webhookHost ? F.webhookSet(route.webhookHost) : F.webhookNone,
    hasWebhook: route?.webhookHost != null,
  };
}

/** Whether alerts for the client reach a channel of its own: a contact is told besides, not instead. */
const hasChannel = (r: ClientRoute) => !r.off && (r.slack !== null || r.webhook !== null);

/** Whether the client is set up: a channel of its own, or its client alerts on with a contact to tell. */
const isSetUp = (r: ClientRoute) => hasChannel(r) || (!r.off && r.contact !== null);

function titleOf(total: number, left: number): string {
  if (total === 0) return 'No client has a route yet.';
  const own = total - left;
  const clients = `${count(total)} ${plural(total, 'client', 'clients')}`;
  if (left === 0)
    return total === 1 ? 'Your client has its own route.' : `All ${clients} have their own route.`;
  if (own === 0)
    return total === 1
      ? 'Your client’s alerts go to your channel.'
      : `All ${clients} send alerts to your channel.`;
  return `${count(own)} of ${clients} ${plural(own, 'has its', 'have their')} own route.`;
}

export function clientRoutingView(
  routes: readonly ClientRoute[],
  form: ClientRouteFormView | null = null,
): ClientRoutingView {
  const left = routes.filter((r) => !isSetUp(r));
  const cell = (value: string | null, none: string, off = false) => ({
    text: value === null ? none : off ? `${value}, ${COPY.off}` : value,
    own: value !== null && !off,
  });
  const saved = (r: ClientRoute) => r.slack !== null || r.webhook !== null || r.contact !== null;
  return {
    headline: {
      situation: left.length ? 'routes-left' : 'routes-set',
      meta: COPY.page,
      title: titleOf(routes.length, left.length),
      lead: COPY.lead,
      actions: left.length
        ? [
            {
              label:
                left.length === 1
                  ? 'Set up the remaining client'
                  : `Set up the ${count(left.length)} remaining clients`,
              href: `#${FIRST_LEFT_ANCHOR}`,
              // An open form's Save is the page's one orange control.
              primary: form === null,
            },
          ]
        : [],
      evidence: null,
    },
    table: {
      title: COPY.title,
      note: COPY.note,
      rows: routes.map((r) => ({
        key: r.id,
        host: r.host,
        // A client whose own channel is a webhook alone does not use the agency's Slack.
        slack: cell(r.slack, hasChannel(r) ? COPY.noSlack : COPY.defaultChannel, r.off),
        webhook: cell(r.webhook, COPY.noWebhook, r.off),
        contact: cell(r.contact, COPY.notTold, r.off),
        action: saved(r) ? COPY.change : COPY.setUp,
        href: clientRouteHref(r.id),
        first: r === left[0],
      })),
    },
    form,
    coming: { ...COPY.coming, label: COMING_SOON },
  };
}

/** The account's Slack card as the agency's page names it: the channel a client without one uses. */
export function withDefaultChannel(data: IntegrationsView): IntegrationsView {
  return {
    ...data,
    cards: data.cards.map((card) => ({
      ...card,
      title: COPY.channelTitle,
      status: { ...card.status, label: capitalise(card.status.label) },
      test: card.test && { ...card.test, label: COPY.test },
    })),
  };
}
