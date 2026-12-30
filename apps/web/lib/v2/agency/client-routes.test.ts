/**
 * Issues #647 and #713: which addresses a client's route may store, what a save may hold, what it asks
 * the database for, and where alerts go. The save on the real functions is the route's own test.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it } from 'vitest';
import {
  readRouteChange,
  resolveDestinations,
  saveClientRoute,
  storableAddress,
  storableSlack,
  type StoredDestinations,
} from './client-routes';

const PUBLIC = async () => ['93.184.215.14'];
const to =
  (...ips: string[]) =>
  async () =>
    ips;
const never = async () => {
  throw new Error('looked up');
};

/** The case's name, never the address, is what a failure prints. */
describe('storableAddress', () => {
  it.each([
    ['http', 'http://hooks.client.example/a'],
    ['file', 'file:///etc/passwd'],
    ['gopher', 'gopher://hooks.client.example/'],
    ['ftp', 'ftp://hooks.client.example/a'],
    ['javascript', 'javascript:alert(1)'],
    ['loopback', 'https://127.0.0.1/a'],
    ['unspecified', 'https://0.0.0.0/a'],
    ['private 10', 'https://10.0.0.5/a'],
    ['private 172', 'https://172.16.0.5/a'],
    ['private 192', 'https://192.168.1.5/a'],
    ['link-local metadata', 'https://169.254.169.254/latest'],
    ['IPv6 loopback', 'https://[::1]/a'],
    ['IPv6 unspecified', 'https://[::]/a'],
    ['IPv6 private', 'https://[fd00::1]/a'],
    ['IPv6 link-local', 'https://[fe80::1]/a'],
    ['IPv6 mapped', 'https://[::ffff:169.254.169.254]/a'],
    ['decimal', 'https://2130706433/a'],
    ['hex', 'https://0x7f000001/a'],
    ['octal', 'https://0177.0.0.1/a'],
    ['trailing dot', 'https://127.0.0.1./a'],
    ['percent-encoded', 'https://%31%32%37.0.0.1/a'],
    ['capital localhost', 'HTTPS://LOCALHOST/a'],
    ['localhost with a trailing dot', 'https://localhost./a'],
    ['user information', 'https://hooks.client.example@169.254.169.254/a'],
    ['user information on a public name', 'https://u:p@hooks.client.example/a'],
  ])('refuses %s without looking anything up', async (_name, url) => {
    let looked = false;
    const answer = await storableAddress(url, async () => {
      looked = true;
      return ['93.184.215.14'];
    });
    expect(answer === null).toBe(true);
    expect(looked).toBe(false);
  });

  it.each([
    ['a private address', to('10.0.0.5')],
    ['the metadata address', to('169.254.169.254')],
    ['IPv6 loopback', to('::1')],
    ['a public and a private address', to('93.184.215.14', '192.168.0.1')],
    ['a public IPv4 and a private IPv6', to('93.184.215.14', 'fd00::1')],
    ['no address', to()],
    ['a failed lookup', never],
  ])('refuses a public name that resolves to %s', async (_name, resolve) => {
    expect((await storableAddress('https://hooks.client.example/a', resolve)) === null).toBe(true);
  });

  it('gives back the normalised address of a public name, and looks up that name', async () => {
    const asked: string[] = [];
    const url = await storableAddress(' HTTPS://Hooks.Client.Example./a ', async (host) => {
      asked.push(host);
      return ['93.184.215.14', '2606:2800:21f:cb07:6820:80da:af6b:8b2c'];
    });
    expect(url).toBe('https://hooks.client.example./a');
    expect(asked).toEqual(['hooks.client.example']);
  });
});

describe('storableSlack', () => {
  it('takes Slack’s incoming-webhook form and nothing else', async () => {
    const ok = 'https://hooks.slack.com/services/T0/B0/test';
    expect((await storableSlack(ok, PUBLIC)) === ok).toBe(true);
    for (const bad of [
      'https://hooks.slack.com/workflows/T0/B0/test',
      'https://hooks.slack.com.evil.example/services/T0/B0/test',
      'https://hooks.slack.com@evil.example/services/T0/B0/test',
      'https://evil.example/services/T0/B0/test',
      'http://hooks.slack.com/services/T0/B0/test',
    ])
      expect((await storableSlack(bad, PUBLIC)) === null).toBe(true);
    expect((await storableSlack(ok, to('10.0.0.1'))) === null).toBe(true);
  });
});

describe('readRouteChange', () => {
  const json = (fields: Record<string, unknown>) => readRouteChange({ kind: 'json', fields });
  const form = (fields: Record<string, string>) => readRouteChange({ kind: 'form', fields });
  const mail = (n: number) => Array.from({ length: n }, (_, i) => `p${i}@client.example`);

  it.each([
    ['a malformed email', { contacts: ['not-an-email'] }],
    ['an email over 254 characters', { contacts: [`${'a'.repeat(250)}@b.example`] }],
    ['eleven contacts', { contacts: mail(11) }],
    ['a header injected in an email', { contacts: ['a@b.example\r\nBcc: x@y.example'] }],
    ['a line break after an email', { contacts: ['a@b.example\r\n'] }],
    ['a line break in a channel name', { slackLabel: 'one\r\ntwo' }],
    ['a channel name over 80 characters', { slackLabel: 'a'.repeat(81) }],
    ['a field it does not know', { enabled: true, account_id: 'x' }],
    ['a Vault secret id', { slack_vault_secret_id: 'x' }],
    ['nothing', {}],
    ['set and clear at once', { clearSlack: true, slackWebhookUrl: 'https://x.example/' }],
  ])('refuses %s', (_name, fields) => {
    expect(json(fields)).toBeNull();
  });

  it('refuses the same in a form’s one contacts field', () => {
    expect(form({ contacts: 'a@b.example\r\nBcc: x@y.example' })).toBeNull();
    expect(form({ contacts: 'a@b.example, \r\n' })).toBeNull();
    expect(form({ contacts: mail(11).join(',') })).toBeNull();
  });

  it('reads a form: an unticked box is off, an empty address keeps what is stored', () => {
    expect(
      form({
        contacts: ' A@b.example, c@d.example,a@b.example, ',
        slackWebhookUrl: '',
        slackLabel: ' #shop ',
        webhookUrl: '',
      }),
    ).toEqual({
      enabled: false,
      clearSlack: false,
      clearWebhook: false,
      contacts: ['a@b.example', 'c@d.example'],
      slackLabel: '#shop',
    });
    expect(form({ enabled: 'on' })).toMatchObject({ enabled: true });
    expect(json({ contacts: mail(10) })!.contacts).toHaveLength(10);
  });
});

describe('saveClientRoute', () => {
  const SLACK = 'https://hooks.slack.com/services/T0/B0/test';
  const HOOK = 'https://hooks.client.example/in/abcd';
  const none = { slack: null, webhook: null };
  type Answer = { data?: unknown; error?: { code: string; message: string } | null };

  /** Clients that find nothing stored and answer each function with `answers`; `asked` is each request. */
  function clients(answers: Record<string, Answer> = {}) {
    const asked: [string, unknown?][] = [];
    const chain = (name: string): unknown => {
      asked.push([name]);
      const c: Record<string, unknown> = {
        then: (done: (a: Answer) => unknown) => done({ data: null, error: null }),
      };
      for (const m of ['select', 'eq', 'maybeSingle', 'delete']) c[m] = () => c;
      return c;
    };
    const client = {
      from: chain,
      rpc: async (fn: string, args: unknown) => {
        asked.push([fn, args]);
        return { data: null, error: null, ...answers[fn] };
      },
    } as unknown as SupabaseClient;
    return { asked, both: { session: client, admin: client } };
  }

  it('sends the function its exact arguments, null where the change says nothing', async () => {
    const { asked, both } = clients();
    const change = { enabled: true, contacts: ['a@b.example'], slackLabel: '' };
    expect(await saveClientRoute(both, 'a1', 's1', change, none)).toEqual({ ok: true });
    expect(asked).toEqual([
      [
        'save_client_alert_route',
        {
          p_account: 'a1',
          p_site: 's1',
          p_client_label: null,
          p_slack_url: null,
          p_slack_channel_label: null,
          p_clear_slack: false,
          p_enabled: true,
          p_email_recipients: ['a@b.example'],
          p_webhook_destination_id: null,
          p_clear_webhook: false,
        },
      ],
    ]);
  });

  it.each([
    ['PGRST202', 'address_unavailable'],
    ['42883', 'address_unavailable'],
    ['23514', 'agency_required'],
    ['22023', 'invalid'],
  ])('answers %s from the route function as %s', async (code, refusal) => {
    const { both } = clients({ save_client_alert_route: { error: { code, message: SLACK } } });
    const saved = await saveClientRoute(both, 'a1', 's1', { enabled: true }, none);
    expect(saved).toEqual({ ok: false, code: refusal });
  });

  it.each(['save_client_alert_route', 'save_webhook_destination'])(
    'a fault in %s is thrown with its code and without its message',
    async (fn) => {
      const { both } = clients({
        save_webhook_destination: { data: { id: 'w1', created: true } },
        [fn]: { error: { code: 'XX000', message: `bad value ${SLACK} ${HOOK}` } },
      });
      const thrown = await saveClientRoute(
        both,
        'a1',
        's1',
        { enabled: true },
        { slack: SLACK, webhook: HOOK },
      ).then(
        () => 'saved',
        (e: Error) => `${e.message} ${e.stack}`,
      );
      expect(thrown).toContain('XX000');
      expect(thrown.includes('https://')).toBe(false);
    },
  );

  it('deletes a webhook it made when the route is refused, and leaves one it only replaced', async () => {
    for (const created of [true, false]) {
      const { asked, both } = clients({
        save_webhook_destination: { data: { id: 'w1', created } },
        save_client_alert_route: { error: { code: '23514', message: '' } },
      });
      const change = { enabled: true };
      await saveClientRoute(both, 'a1', 's1', change, { slack: null, webhook: HOOK });
      expect(asked.map(([name]) => name)).toEqual([
        'webhook_destinations',
        'save_webhook_destination',
        'save_client_alert_route',
        ...(created ? ['webhook_destinations'] : []),
      ]);
    }
  });
});

describe('resolveDestinations (R10)', () => {
  const site = { id: 's1', accountId: 'a1', clientName: ' Northwind ' };
  const dflt = { accountId: 'a1', slack: 'a1-slack', webhook: null, contacts: [] };
  const route = (own: Partial<StoredDestinations>): StoredDestinations => ({
    accountId: 'a1',
    siteId: null,
    clientKey: null,
    enabled: true,
    slack: null,
    webhook: null,
    contacts: [],
    ...own,
  });
  const bySite = route({ siteId: 's1', slack: 'site-slack', contacts: ['c@client.example'] });
  const byClient = route({ clientKey: 'northwind', webhook: 'client-hook' });

  it('takes the site’s route, then the client group’s, then the account’s default', () => {
    expect(resolveDestinations(site, [byClient, bySite], dflt)).toEqual({
      from: 'site',
      slack: 'site-slack',
      webhook: null,
      contacts: ['c@client.example'],
    });
    const off = { ...bySite, enabled: false };
    expect(resolveDestinations(site, [off, byClient], dflt)).toEqual({
      from: 'client',
      slack: null,
      webhook: 'client-hook',
      contacts: [],
    });
    expect(resolveDestinations(site, [off, { ...byClient, enabled: false }], dflt)).toMatchObject({
      from: 'default',
      slack: 'a1-slack',
      contacts: [],
    });
  });

  it('a route with a contact alone tells the contact and uses the default channel', () => {
    const contact = route({ siteId: 's1', contacts: ['c@client.example'] });
    expect(resolveDestinations(site, [contact], dflt)).toMatchObject({
      from: 'site',
      slack: 'a1-slack',
      contacts: ['c@client.example'],
    });
  });

  it('never uses another account’s route or default, or another site’s', () => {
    const theirs = [
      { ...bySite, accountId: 'a2' },
      { ...byClient, accountId: 'a2' },
      { ...bySite, siteId: 's2' },
    ];
    expect(resolveDestinations(site, theirs, dflt)).toMatchObject({ slack: 'a1-slack' });
    expect(resolveDestinations(site, theirs, { ...dflt, accountId: 'a2' })).toEqual({
      from: 'default',
      slack: null,
      webhook: null,
      contacts: [],
    });
    expect(resolveDestinations({ ...site, clientName: null }, [byClient], dflt)).toMatchObject({
      from: 'default',
    });
  });
});
