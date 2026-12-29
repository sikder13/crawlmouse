/** Issue #647, per-client routing: the counts, the cells and where the page's button goes. */
import { describe, expect, it } from 'vitest';
import { CLIENT_ROUTES } from '../board-fixtures/routing';
import { clientRoutingView, FIRST_LEFT_ANCHOR, type ClientRoute } from './client-routing';

const r = (id: string, own: Partial<ClientRoute> = {}): ClientRoute => ({
  id,
  host: `${id}.example`,
  slack: null,
  webhook: null,
  contact: null,
  ...own,
});

describe('clientRoutingView', () => {
  it('says the board’s headline and button from the fixture’s rows', () => {
    const v = clientRoutingView(CLIENT_ROUTES);
    expect(v.headline.title).toBe(
      '9 of 12 clients send alerts to their own channel. 3 still use yours.',
    );
    expect(v.headline.lead).toBe(
      'Each client site can have its own Slack channel, webhook or contact, so one client’s alert never lands in another client’s channel.',
    );
    expect(v.headline.actions).toEqual([
      { label: 'Set up the 3 remaining clients', href: `#${FIRST_LEFT_ANCHOR}`, primary: true },
    ]);
    expect(v.table.title).toBe('Where each client’s alerts go');
    expect(v.table.rows).toHaveLength(12);
    expect(v.coming.body).toBe(
      'Reports and emails from your own domain and address, and a read-only API for your own dashboards.',
    );
  });

  it('a client with no route shows the default channel, no webhook and nobody told', () => {
    const [row] = clientRoutingView([r('a')]).table.rows;
    expect([row!.slack.text, row!.webhook.text, row!.contact.text, row!.action]).toEqual([
      'your default channel',
      'none',
      'client not told',
      'Set up',
    ]);
  });

  it('a webhook alone is a route of its own; a contact alone is not', () => {
    const v = clientRoutingView([
      r('a', { webhook: 'hooks.a.example' }),
      r('b', { contact: 'b@b.example' }),
    ]);
    expect(v.table.rows.map((x) => x.action)).toEqual(['Change', 'Set up']);
    expect(v.headline.title).toBe(
      '1 of 2 clients sends alerts to its own channel. 1 still uses yours.',
    );
    expect(v.headline.actions[0]!.label).toBe('Set up the remaining client');
  });

  it('marks only the first client left, for the button to go to', () => {
    const v = clientRoutingView([r('a', { slack: '#a' }), r('b'), r('c')]);
    expect(v.table.rows.map((x) => x.first)).toEqual([false, true, false]);
  });

  it('offers no button when every client has a route, or there is no client', () => {
    const all = clientRoutingView([r('a', { slack: '#a' }), r('b', { slack: '#b' })]);
    expect(all.headline.title).toBe('All 2 clients send alerts to their own channel.');
    expect(all.headline.actions).toEqual([]);
    const none = clientRoutingView([]);
    expect(none.headline.title).toBe('No client has a route yet.');
    expect(none.headline.actions).toEqual([]);
    expect(clientRoutingView([r('a'), r('b')]).headline.title).toBe(
      'All 2 clients send alerts to your channel.',
    );
  });
});
