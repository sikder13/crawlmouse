/**
 * Where each client's alerts go, as data (issue #647): Settings › Integrations of an agency. Pure
 * over `ClientRoute` rows, which `lib/v2/board-fixtures/routing.ts` fills. Nothing here can be
 * saved: no route stores one yet, so a row's control names what it will do and carries no address.
 */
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
}

export interface ClientRouteRowView {
  key: string;
  host: string;
  slack: { text: string; own: boolean };
  webhook: { text: string; own: boolean };
  contact: { text: string; own: boolean };
  action: string;
  /** The first client with no route of its own: where the page's button goes. */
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
  coming: { title: string; label: string; body: string };
}

/** The id of the first client left to set up. */
export const FIRST_LEFT_ANCHOR = 'client-to-set-up';

/** Whether alerts for the client reach a channel of its own: a contact is told besides, not instead. */
const hasOwn = (r: ClientRoute) => r.slack !== null || r.webhook !== null;

function titleOf(total: number, left: number): string {
  if (total === 0) return 'No client has a route yet.';
  const own = total - left;
  const clients = `${count(total)} ${plural(total, 'client', 'clients')}`;
  if (left === 0)
    return total === 1
      ? 'Your client’s alerts go to its own channel.'
      : `All ${clients} send alerts to their own channel.`;
  if (own === 0)
    return total === 1
      ? 'Your client’s alerts go to your channel.'
      : `All ${clients} send alerts to your channel.`;
  return `${count(own)} of ${clients} ${plural(own, 'sends', 'send')} alerts to ${plural(own, 'its', 'their')} own channel. ${count(left)} still ${plural(left, 'uses', 'use')} yours.`;
}

export function clientRoutingView(routes: readonly ClientRoute[]): ClientRoutingView {
  const left = routes.filter((r) => !hasOwn(r));
  const cell = (value: string | null, none: string) => ({
    text: value ?? none,
    own: value !== null,
  });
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
              primary: true,
            },
          ]
        : [],
      evidence: null,
    },
    table: {
      title: COPY.title,
      note: COPY.notYet,
      rows: routes.map((r) => ({
        key: r.id,
        host: r.host,
        slack: cell(r.slack, COPY.defaultChannel),
        webhook: cell(r.webhook, COPY.noWebhook),
        contact: cell(r.contact, COPY.notTold),
        action: hasOwn(r) ? COPY.change : COPY.setUp,
        first: r === left[0],
      })),
    },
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
