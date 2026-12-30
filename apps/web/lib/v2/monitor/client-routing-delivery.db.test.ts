/**
 * Issue #749: an incident's messages with an agency client's alert route, over the shipped stores and
 * the migrations' own functions on PGlite. Mail and Slack are local (test-support/delivery-world.ts).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Call } from '../../../__tests__/helpers/postgrest-pglite';
import { hashMailAddress } from '../mail/address-hash';
import { verifyUnsubscribe } from '../mail/unsubscribe-token';
import { recordSighting } from './confirm-read';
import { buildFiveParts } from './five-parts';
import { incidentDelivery, type IncidentDeliveryDeps } from './incident-delivery';
import { incidentStore } from './incidents-store';
import { engineOn } from './look-wiring';
import {
  deliveryWorld,
  MANAGER,
  ON,
  OWNER,
  PEPPER,
  SLACK_URL,
  type DeliveryWorld,
} from './test-support/delivery-world';

const ANN = 'ann@client.test';
const BOB = 'bob@client.test';
const CAT = 'cat@client.test';
const CLIENT_SLACK = 'https://hooks.slack.com/services/T1111/B1111/clientSecretOne';
const OTHER_SLACK = 'https://hooks.slack.com/services/T2222/B2222/clientSecretTwo';
const HOOK_URL = 'https://hooks.lab.crawlmouse.com/in/hookSecret';
const AGENCY = ['sent email', 'sent email', 'sent slack'];
const NOT_TOLD = 'suppressed client_not_told email';

let w: DeliveryWorld;
beforeAll(async () => {
  w = await deliveryWorld();
}, 120_000);
beforeEach(async () => {
  await w.fresh();
  await w.rows(`delete from public.seats where account_id = $1 and id <> $2 and id <> $3`, [
    w.accountId,
    w.seatId,
    w.managerSeat,
  ]);
  await w.tier('agency');
});
afterAll(async () => {
  await w?.db.close();
});

type Sb = DeliveryWorld['sb'];
const PARTS = buildFiveParts({
  what_changed: 'Googlebot is blocked by robots.txt',
  where: '/',
  likely_cause: 'robots.txt now says "Disallow: /" for Googlebot',
  next_step: 'Remove the robots.txt rule that disallows Googlebot',
  what_tested: 'robots.txt, for Googlebot on /, twice, two minutes apart',
});
const at = () => new Date(w.clock).toISOString();
const wait = (minutes: number) => void (w.clock += minutes * 60_000);
const store = (accountId = w.accountId) => incidentStore({ env: ON, engineOn }, w.sb, accountId);

/** An urgent incident of a site, opened now by its confirm read. */
async function open(siteId = w.siteId, path = '/', accountId = w.accountId) {
  const cause_key = JSON.stringify(['text', null, 300, path]);
  const seen = new Date(w.clock - 120_000).toISOString();
  const answer = await store(accountId).confirmed(
    recordSighting({ site_id: siteId, cause_key, level: 'urgent' }, '/', seen),
    { at: at(), timed_out: false, status: 200, sees_condition: true },
    PARTS,
  );
  if (answer.outcome !== 'confirmed' || answer.answer.step !== 'open') throw new Error('not open');
  return answer.answer.incident.id;
}
const deliver = (
  id: string,
  over: Partial<IncidentDeliveryDeps> = {},
  sb: Sb = w.sb,
  accountId = w.accountId,
) => incidentDelivery(w.deps(over, sb)).deliver(accountId, id, 'hourly_robots_read');
const recover = (id: string) => store().recover(id, at());

/** Whom the messages went to since this was last asked, and forgets them. */
function sent() {
  const to = [...w.mails.map((m) => m.to), ...w.posts.map((p) => p.url)].sort();
  w.mails = [];
  w.posts = [];
  return to;
}
const sorted = (...to: string[]) => [...to].sort();
const rowCount = async () => (await w.rows(`select id from public.incident_deliveries`)).length;
const suppress = (address: string) =>
  w.rows(`insert into public.email_suppressions values ($1, 'complaint', now(), now())`, [
    hashMailAddress(PEPPER, address),
  ]);
async function webhook(siteId: string | null, label = 'Client webhook') {
  const [row] = await w.rows(
    `select public.save_webhook_destination($1, $2, $3, $4, $5) ->> 'id' as id`,
    [w.accountId, siteId, label, HOOK_URL, 's'.repeat(40)],
  );
  return row!.id as string;
}
/** A client whose requests naming `what` (a table or a function) fail. */
const failing = (what: string) =>
  w.client({
    before: async (request) => {
      if (request[0]![1] === what) throw new Error(`${what} is not answering`);
    },
  });

describe('client alerts off', () => {
  it.each<[string, () => Promise<void>]>([
    ['no route', async () => undefined],
    [
      'a route that is off',
      () => w.route({ enabled: false, contacts: [ANN], slack: CLIENT_SLACK }),
    ],
    [
      'a route that is off and a client’s that is off',
      async () => {
        await w.rows(`update public.sites set client_name = 'Acme' where id = $1`, [w.siteId]);
        await w.route({ enabled: false, contacts: [ANN] });
        await w.route({ client: 'Acme', enabled: false, contacts: [BOB] });
      },
    ],
  ])('%s: the agency is told as before, and the client’s row says it was not', async (_, set) => {
    await set();
    const id = await open();
    expect(await deliver(id)).toEqual({ sent: 3, failed: 0, suppressed: 1, again: null });
    expect(sent()).toEqual(sorted(MANAGER, OWNER, SLACK_URL));
    expect(await w.told(id)).toEqual([...AGENCY, NOT_TOLD]);
    const [row] = await w.rows(
      `select destination_label from public.incident_deliveries where reason = 'client_not_told'`,
    );
    expect(row!.destination_label).toBe('The client');
  });

  it('an account not on Agency: its routes are not read, and it is told as before', async () => {
    await w.route({ contacts: [ANN], slack: CLIENT_SLACK });
    await w.tier('pro');
    const id = await open();
    const log: Call[][] = [];
    await deliver(id, {}, w.client({ log }));
    expect(sent()).toEqual(sorted(MANAGER, OWNER, SLACK_URL));
    expect(await w.told(id)).toEqual(AGENCY);
    expect(JSON.stringify(log)).not.toMatch(/client_alert_routes|read_client_slack/);
  });

  it('a site whose every rule is off: nobody is told, and no place of the day is taken', async () => {
    await w.route({ contacts: [ANN], slack: CLIENT_SLACK });
    await w.rows(`update public.alert_rules set enabled = false`);
    for (const n of [1, 2, 3]) {
      const id = await open(w.siteId, `/${n}`);
      await deliver(id);
      expect(await w.told(id)).toEqual([NOT_TOLD]);
    }
    expect(sent()).toEqual([]);
    await w.rows(`update public.alert_rules set enabled = true`);
    expect(await deliver(await open(w.siteId, '/later'))).toMatchObject({ sent: 4 });
  });
});

describe('a route with contacts', () => {
  it('adds them to the agency’s own people and channel', async () => {
    await w.route({ contacts: [ANN, BOB] });
    const id = await open();
    expect(await deliver(id)).toEqual({ sent: 5, failed: 0, suppressed: 0, again: null });
    expect(sent()).toEqual(sorted(MANAGER, OWNER, ANN, BOB, SLACK_URL));
    expect(await w.told(id)).toEqual([...Array(4).fill('sent email'), 'sent slack']);
  });

  it.each(['urgent', 'worth_knowing', 'for_the_record'] as const)(
    'takes an urgent incident at a least level of %s',
    async (minLevel) => {
      await w.route({ contacts: [ANN], minLevel });
      await deliver(await open());
      expect(sent()).toContain(ANN);
    },
  );

  it('leaves out an incident below its least level, which goes as without a route', async () => {
    await w.route({ contacts: [ANN], slack: CLIENT_SLACK, minLevel: 'urgent' });
    const to = await w.deps().delivery.resolveDestinations(w.accountId, w.siteId, 'worth_knowing');
    expect(to.map((d) => [d.destination_label, d.notSent?.reason])).toEqual([
      ['o…@example.test', undefined],
      ['m…@example.test', undefined],
      ['Slack', undefined],
      ['The client', 'client_not_told'],
    ]);
  });

  it('gives a contact its address’s own unsubscribe link, and a seat its seat’s', async () => {
    await w.route({ contacts: [ANN] });
    await deliver(await open());
    const targets = Object.fromEntries(
      w.mails.map((m) => {
        const token = /[?&]t=([\w.-]+)/.exec(m.headers['List-Unsubscribe']!)![1]!;
        expect(m.html).toContain(token);
        return [m.to, verifyUnsubscribe('u'.repeat(40), token, new Date(w.clock))];
      }),
    );
    expect(targets).toMatchObject({
      [ANN]: { ok: true, kind: 'address', addressHash: hashMailAddress(PEPPER, ANN) },
      [OWNER]: { ok: true, kind: 'alerts', seatId: w.seatId },
      [MANAGER]: { ok: true, kind: 'alerts', seatId: w.managerSeat },
    });
  });

  it('mails no contact who unsubscribed or complained, and says so', async () => {
    await w.route({ contacts: [ANN, BOB] });
    await suppress(ANN);
    const id = await open();
    expect(await deliver(id)).toMatchObject({ sent: 4, failed: 1, suppressed: 0 });
    expect(sent()).toEqual(sorted(MANAGER, OWNER, BOB, SLACK_URL));
    expect(await w.told(id)).toContain('failed address_suppressed email');

    // With no contact left to tell, the client was not told.
    await suppress(BOB);
    const next = await open(w.siteId, '/next');
    await deliver(next);
    expect(sent()).toEqual(sorted(MANAGER, OWNER, SLACK_URL));
    expect(await w.told(next)).toContain(NOT_TOLD);
  });

  it('waits to say the client was not told while a try is still due', async () => {
    await w.route({ contacts: [ANN] });
    w.mailAnswer = { ok: false, code: 'resend_500', retryable: true };
    const id = await open();
    await deliver(id);
    expect(await w.told(id)).not.toContain(NOT_TOLD);
    w.mailAnswer = { ok: false, code: 'resend_422', retryable: false };
    wait(3);
    await deliver(id);
    expect(await w.told(id)).toContain(NOT_TOLD);
  });
});

describe('a route with its own Slack', () => {
  it('is told there and not in the account’s, by the one function that reads it', async () => {
    await w.route({ slack: CLIENT_SLACK, slackChannel: '#client' });
    const id = await open();
    const log: Call[][] = [];
    expect(await deliver(id, {}, w.client({ log }))).toEqual({
      sent: 3,
      failed: 0,
      suppressed: 0,
      again: null,
    });
    expect(sent()).toEqual(sorted(MANAGER, OWNER, CLIENT_SLACK));
    expect(await w.told(id)).toEqual(AGENCY);
    const [row] = await w.rows(
      `select destination_label from public.incident_deliveries where channel = 'slack'`,
    );
    expect(row!.destination_label).toBe('#client');

    const asked = log.map((request) => request[0]!);
    const reads = asked.filter(([, name]) => name === 'read_client_slack_for_sending');
    expect(reads.length).toBeGreaterThan(0);
    for (const [method, , args] of reads) {
      expect([method, args]).toEqual(['rpc', { p_account: w.accountId, p_site: w.siteId }]);
    }
    expect(JSON.stringify(log)).not.toMatch(/vault/i);
  });

  it('does not need the account to have Slack, or a rule to name it', async () => {
    await w.rows(`update public.alert_rules set channels = '{email}'`);
    await w.route({ slack: CLIENT_SLACK });
    await deliver(await open());
    expect(sent()).toEqual(sorted(MANAGER, OWNER, CLIENT_SLACK));
  });

  it('that refuses the message is a failure, and the account’s is not used', async () => {
    await w.route({ slack: CLIENT_SLACK });
    w.slackStatus = 404;
    const id = await open();
    await deliver(id);
    w.slackStatus = 200;
    await deliver(id);
    expect(sent()).toEqual(sorted(MANAGER, OWNER, CLIENT_SLACK));
    expect(await w.told(id)).toEqual([
      'failed slack_404 slack',
      'sent email',
      'sent email',
      NOT_TOLD,
    ]);
  });

  /** The function's answer changed, as a client over the same database. */
  const answering = (change: (row: Record<string, unknown>) => Record<string, unknown>): Sb => {
    const rpc = async (fn: string, args: Record<string, unknown>) => {
      const { data, error } = await w.sb.rpc(fn, args);
      const changes = fn === 'read_client_slack_for_sending' && !error;
      return { data: changes ? (data as Record<string, unknown>[]).map(change) : data, error };
    };
    return { from: (table: string) => w.sb.from(table), rpc } as unknown as Sb;
  };
  it.each<[string, () => Sb | Promise<Sb>]>([
    ['cannot be read', () => failing('read_client_slack_for_sending')],
    [
      'is no longer in the Vault',
      async () => {
        await w.rows(`delete from vault.secrets where name like 'client_slack_webhook:%'`);
        return w.sb;
      },
    ],
    ['is another route’s', () => answering((r) => ({ ...r, route_id: w.siteId }))],
    ['is another account’s', () => answering((r) => ({ ...r, account_id: w.other.accountId }))],
    ['is not Slack’s', () => answering((r) => ({ ...r, slack_url: 'https://evil.example/x' }))],
  ])('that %s is a failure: contacts are told, the account’s is not used', async (_, sbOf) => {
    await w.route({ slack: CLIENT_SLACK, contacts: [ANN] });
    const id = await open();
    const sb = await sbOf();
    expect(await deliver(id, {}, sb)).toMatchObject({ sent: 3, failed: 1, again: null });
    // Readable again: the failure stands, and nothing more is sent.
    await deliver(id);
    expect(sent()).toEqual(sorted(MANAGER, OWNER, ANN));
    expect(await w.told(id)).toEqual([
      'failed client_slack_unreadable slack',
      'sent email',
      'sent email',
      'sent email',
    ]);
  });
});

describe('a route with a webhook', () => {
  it('is stored as not sent while no sender is connected, and nothing is sent in its place', async () => {
    await w.route({ webhookId: await webhook(w.siteId) });
    const id = await open();
    await deliver(id);
    await deliver(id);
    expect(sent()).toEqual(sorted(MANAGER, OWNER));
    expect(await w.told(id)).toEqual([
      'sent email',
      'sent email',
      NOT_TOLD,
      'suppressed webhook_not_connected webhook',
    ]);
    const [row] = await w.rows(
      `select destination_label from public.incident_deliveries where channel = 'webhook'`,
    );
    expect(row!.destination_label).toBe('hooks.lab.crawlmouse.com');
  });

  it('is told once when one is, unless the webhook is off', async () => {
    const sendWebhook = vi.fn(async () => ({ ok: true, httpStatus: 200 }) as const);
    const over = () => ({ delivery: { ...w.deps().delivery, sendWebhook } });
    const hook = await webhook(w.siteId);
    await w.route({ webhookId: hook });
    const id = await open();
    await deliver(id, over());
    await deliver(id, over());
    expect(sendWebhook).toHaveBeenCalledTimes(1);
    expect(await w.told(id)).toEqual(['sent email', 'sent email', 'sent webhook']);

    await w.rows(`update public.webhook_destinations set enabled = false where id = $1`, [hook]);
    const off = await open(w.siteId, '/off');
    await deliver(off, over());
    expect(sendWebhook).toHaveBeenCalledTimes(1);
    expect(await w.told(off)).toContain('suppressed webhook_off webhook');
  });
});

describe('a route with no channel and no contact', () => {
  it('uses the account’s channel, once', async () => {
    await w.route({});
    const id = await open();
    await deliver(id);
    await deliver(id);
    expect(sent()).toEqual(sorted(MANAGER, OWNER, SLACK_URL));
    expect(await w.told(id)).toEqual([...AGENCY, NOT_TOLD]);
  });

  it('stores the account’s webhook as not sent beside its Slack', async () => {
    await webhook(null, 'Ours');
    await w.route({ contacts: [ANN] });
    const id = await open();
    await deliver(id);
    expect(sent()).toEqual(sorted(MANAGER, OWNER, ANN, SLACK_URL));
    expect(await w.told(id)).toContain('suppressed webhook_not_connected webhook');
  });
});

describe('two clients', () => {
  const named = (name: string, siteId: string) =>
    w.rows(`update public.sites set client_name = $1 where id = $2`, [name, siteId]);

  it('of one agency never cross, by a site’s route or by a client’s', async () => {
    const two = await w.addSite('two.lab.crawlmouse.com');
    const three = await w.addSite('three.lab.crawlmouse.com');
    await named('Acme', w.siteId);
    await named(' ACME ', two);
    await named('Bolt', three);
    await w.route({ client: 'Acme', contacts: [ANN], slack: CLIENT_SLACK });
    await w.route({ client: 'Bolt', contacts: [BOB], slack: OTHER_SLACK });
    await deliver(await open());
    expect(sent()).toEqual(sorted(MANAGER, OWNER, ANN, CLIENT_SLACK));
    await deliver(await open(two));
    expect(sent()).toEqual(sorted(MANAGER, OWNER, ANN, CLIENT_SLACK));
    await deliver(await open(three));
    expect(sent()).toEqual(sorted(MANAGER, OWNER, BOB, OTHER_SLACK));

    // A site's own route comes before its client's, and only for that site.
    await w.route({ siteId: two, contacts: [CAT] });
    await deliver(await open(two, '/own'));
    expect(sent()).toEqual(sorted(MANAGER, OWNER, CAT, SLACK_URL));
    await deliver(await open(w.siteId, '/own'));
    expect(sent()).toEqual(sorted(MANAGER, OWNER, ANN, CLIENT_SLACK));
    // Off, the client's is used.
    await w.route({ siteId: two, enabled: false });
    await deliver(await open(two, '/off'));
    expect(sent()).toEqual(sorted(MANAGER, OWNER, ANN, CLIENT_SLACK));
  });

  it('with one name at two agencies never cross', async () => {
    const theirs = w.other;
    await w.rows(
      `update public.accounts set state = 'agency', tier = 'agency', trial_variant = null,
         trial_ends_at = null, current_subscription_id = 'sub_other',
         state_history = state_history || jsonb_build_object('state', 'agency', 'since', now())
        where id = $1`,
      [theirs.accountId],
    );
    await named('Acme', w.siteId);
    await named('Acme', theirs.siteId);
    await w.route({ client: 'Acme', contacts: [ANN], slack: CLIENT_SLACK });
    await w.route({
      accountId: theirs.accountId,
      client: 'Acme',
      contacts: [BOB],
      slack: OTHER_SLACK,
    });
    await deliver(await open());
    expect(sent()).toEqual(sorted(MANAGER, OWNER, ANN, CLIENT_SLACK));
    const id = await open(theirs.siteId, '/', theirs.accountId);
    await deliver(id, {}, w.sb, theirs.accountId);
    expect(sent()).toEqual(sorted('other@example.test', BOB, OTHER_SLACK));
  });
});

describe('a contact who holds a seat', () => {
  const addressOf = async (userId: string) =>
    (await w.rows(`select email from public.users where id = $1`, [userId]))[0]!.email as string;

  it('is told about the sites the seat covers, once, and a route adds no other', async () => {
    const two = await w.addSite('two.lab.crawlmouse.com');
    const { userId, seatId } = await w.seat('developer', [two]);
    const dev = await addressOf(userId);
    await w.route({ contacts: [dev.toUpperCase(), ANN] });
    await w.route({ siteId: two, contacts: [dev] });

    const id = await open();
    await deliver(id);
    expect(sent()).toEqual(sorted(MANAGER, OWNER, ANN, SLACK_URL));
    expect(await w.told(id)).toContain('suppressed seat_not_told email');

    const covered = await open(two);
    await deliver(covered);
    const mail = w.mails.find((m) => m.to === dev)!;
    const token = /[?&]t=([\w.-]+)/.exec(mail.headers['List-Unsubscribe']!)![1]!;
    expect(verifyUnsubscribe('u'.repeat(40), token, new Date(w.clock))).toMatchObject({ seatId });
    expect(sent()).toEqual(sorted(MANAGER, OWNER, dev, SLACK_URL));
    expect(await w.told(covered)).toEqual([...Array(3).fill('sent email'), 'sent slack']);
  });

  it('stays unsubscribed', async () => {
    await w.rows(`select public.unsubscribe_seat($1, 'alerts')`, [w.managerSeat]);
    await w.route({ contacts: [MANAGER] });
    const id = await open();
    await deliver(id);
    expect(sent()).toEqual(sorted(OWNER, SLACK_URL));
    expect(await w.told(id)).toEqual([
      'sent email',
      'sent slack',
      NOT_TOLD,
      'suppressed seat_not_told email',
    ]);
  });
});

describe('a recovery', () => {
  it('goes to those told, less those who can no longer be, and to nobody new', async () => {
    await w.route({ contacts: [ANN, BOB], slack: CLIENT_SLACK });
    const id = await open();
    await deliver(id);
    sent();
    await w.route({ contacts: [BOB, CAT], slack: OTHER_SLACK });
    wait(60);
    await recover(id);
    expect(await deliver(id)).toEqual({ sent: 3, failed: 0, suppressed: 2, again: null });
    await deliver(id);
    expect(sent()).toEqual(sorted(MANAGER, OWNER, BOB));
    expect(await w.told(id, 'recovered')).toEqual([
      'sent email',
      'sent email',
      'sent email',
      'suppressed recipient_gone email',
      'suppressed recipient_gone slack',
    ]);
  });

  it('goes to a contact whose route was turned off since', async () => {
    await w.route({ contacts: [ANN] });
    const id = await open();
    await deliver(id);
    sent();
    await w.route({ enabled: false });
    await recover(id);
    await deliver(id);
    expect(sent()).toEqual(sorted(MANAGER, OWNER, ANN, SLACK_URL));
  });

  it('stays with the account’s channel when the route has its own since, and tells no client', async () => {
    const id = await open();
    await deliver(id);
    sent();
    await w.route({ contacts: [ANN], slack: CLIENT_SLACK });
    await recover(id);
    await deliver(id);
    expect(sent()).toEqual(sorted(MANAGER, OWNER, SLACK_URL));
    expect(await w.told(id, 'recovered')).toEqual(AGENCY);
  });

  it('is not mailed to a contact who unsubscribed since', async () => {
    await w.route({ contacts: [ANN] });
    const id = await open();
    await deliver(id);
    sent();
    await suppress(ANN);
    await recover(id);
    await deliver(id);
    expect(sent()).toEqual(sorted(MANAGER, OWNER, SLACK_URL));
    expect(await w.told(id, 'recovered')).toContain('failed address_suppressed email');
  });

  it('is stored as skipped for a client when the account has left Agency', async () => {
    await w.route({ contacts: [ANN] });
    const id = await open();
    await deliver(id);
    sent();
    await w.tier('pro');
    await recover(id);
    await deliver(id);
    expect(sent()).toEqual(sorted(MANAGER, OWNER, SLACK_URL));
    expect(await w.told(id, 'recovered')).toContain('suppressed recipient_gone email');
  });

  it('is tried again for a contact when the routes could not be read', async () => {
    await w.route({ contacts: [ANN] });
    const id = await open();
    await deliver(id);
    sent();
    await recover(id);
    const { again } = (await deliver(id, {}, failing('client_alert_routes'))) as { again: string };
    expect(again).toBe(new Date(w.clock + 3 * 60_000).toISOString());
    expect(sent()).toEqual(sorted(MANAGER, OWNER, SLACK_URL));
    expect(await w.told(id, 'recovered')).toContain('failed client_route_unreadable email');
    wait(3);
    await deliver(id);
    expect(sent()).toEqual([ANN]);
    expect(await w.told(id, 'recovered')).toEqual([...Array(3).fill('sent email'), 'sent slack']);
  });
});

describe('routes that cannot be read', () => {
  it.each(['client_alert_routes', 'webhook_destinations', 'users'])(
    '%s: the agency is told as before, the client is not, and the failure is stored',
    async (table) => {
      await w.route({ contacts: [ANN], slack: CLIENT_SLACK, webhookId: await webhook(w.siteId) });
      const id = await open();
      expect(await deliver(id, {}, failing(table))).toEqual({
        sent: 3,
        failed: 1,
        suppressed: 0,
        again: null,
      });
      // Readable again: the client stays untold, and its Slack is not told what the account's was.
      await deliver(id);
      expect(sent()).toEqual(sorted(MANAGER, OWNER, SLACK_URL));
      expect(await w.told(id)).toEqual(['failed client_route_unreadable email', ...AGENCY]);
    },
  );
});

describe('one message', () => {
  it('called again, or by several at once, is sent once and stored once', async () => {
    await w.route({ contacts: [ANN, BOB], slack: CLIENT_SLACK, webhookId: await webhook(null) });
    const id = await open();
    await Promise.all([deliver(id), deliver(id), deliver(id)]);
    await deliver(id);
    expect(sent()).toEqual(sorted(MANAGER, OWNER, ANN, BOB, CLIENT_SLACK));
    expect(await rowCount()).toBe(6);
    await recover(id);
    await Promise.all([deliver(id), deliver(id)]);
    await deliver(id);
    expect(sent()).toEqual(sorted(MANAGER, OWNER, ANN, BOB, CLIENT_SLACK));
    expect(await rowCount()).toBe(11);
  });

  it('keeps its channel when the route changes between two calls', async () => {
    await w.route({ contacts: [ANN], slack: CLIENT_SLACK });
    w.mailAnswer = { ok: false, code: 'resend_500', retryable: true };
    const id = await open();
    await deliver(id);
    w.mailAnswer = { ok: true, providerId: 'mem_2' };
    await w.route({ clearSlack: true });
    sent();
    wait(3);
    await deliver(id);
    expect(sent()).toEqual(sorted(MANAGER, OWNER, ANN));
    expect(await w.told(id)).toEqual([...Array(3).fill('sent email'), 'sent slack']);
  });

  it('that did not go to the client does not go later', async () => {
    const id = await open();
    await deliver(id);
    sent();
    await w.route({ contacts: [ANN], slack: CLIENT_SLACK });
    await deliver(id);
    expect(sent()).toEqual([]);
    expect(await w.told(id)).toEqual([...AGENCY, NOT_TOLD]);
  });

  it('that went to the client is not said not to have, once the route is off or empty', async () => {
    await w.route({ contacts: [ANN] });
    const id = await open();
    await deliver(id);
    await w.route({ enabled: false });
    await deliver(id);
    await w.route({ contacts: [] });
    await deliver(id);
    expect(await w.told(id)).toEqual([...Array(3).fill('sent email'), 'sent slack']);
  });

  it('is one of three urgent incidents a day, for the client too', async () => {
    await w.route({ contacts: [ANN] });
    for (const n of [1, 2, 3]) await deliver(await open(w.siteId, `/${n}`));
    expect(sent().filter((to) => to === ANN)).toHaveLength(3);
    const id = await open(w.siteId, '/4');
    await deliver(id);
    await deliver(id);
    expect(sent()).toEqual([]);
    expect(await w.told(id)).toEqual([
      NOT_TOLD,
      ...Array(3).fill('suppressed daily_cap email'),
      'suppressed daily_cap slack',
    ]);
  });

  it('that is stored and not sent takes none of the day’s three places', async () => {
    await w.rows(`update public.alert_rules set channels = '{slack}'`);
    await w.route({ webhookId: await webhook(w.siteId) });
    for (const n of [1, 2, 3]) {
      const id = await open(w.siteId, `/${n}`);
      await deliver(id);
      expect(await w.told(id)).toEqual([NOT_TOLD, 'suppressed webhook_not_connected webhook']);
    }
    expect(sent()).toEqual([]);
    await w.route({ enabled: false });
    await deliver(await open(w.siteId, '/later'));
    expect(sent()).toEqual([SLACK_URL]);
  });
});

describe('what is stored and logged', () => {
  it('holds no address, URL or secret, whatever the channel’s label says', async () => {
    const lines: unknown[] = [];
    const spies = (['log', 'warn', 'error', 'info'] as const).map((m) =>
      vi.spyOn(console, m).mockImplementation((...args) => void lines.push(args)),
    );
    const log: IncidentDeliveryDeps['mail']['log'] = (...args) => void lines.push(args);
    const mail = { ...w.deps().mail, log };
    await w.route({
      contacts: [ANN, BOB, MANAGER],
      slack: CLIENT_SLACK,
      slackChannel: CLIENT_SLACK.slice(8, 80),
      webhookId: await webhook(w.siteId),
    });
    await suppress(BOB);
    const id = await open();
    await deliver(id, { mail });
    await deliver(await open(w.siteId, '/b'), { mail }, failing('read_client_slack_for_sending'));
    await deliver(await open(w.siteId, '/c'), { mail }, failing('client_alert_routes'));
    await recover(id);
    await deliver(id, { mail });
    for (const spy of spies) spy.mockRestore();

    const rows = await w.rows(`select * from public.incident_deliveries`);
    expect(new Set(rows.map((r) => r.status))).toEqual(new Set(['sent', 'failed', 'suppressed']));
    const text = JSON.stringify([rows, lines]);
    for (const secret of [ANN, BOB, MANAGER, OWNER, 'hooks.slack.com', 'clientSecret', '/in/']) {
      expect(text).not.toContain(secret);
    }
  });
});
