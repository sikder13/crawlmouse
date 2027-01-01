/**
 * Issue #754: an incident's signed webhook, through the shipped delivery, stores and database functions
 * on PGlite. The network is a function here: DNS answers from a list, and `request` stands in for
 * `https.request` behind the real poster, so no socket is opened.
 */
import { EventEmitter } from 'node:events';
import type { ClientRequest, IncomingMessage } from 'node:http';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { recordSighting } from './confirm-read';
import { buildFiveParts } from './five-parts';
import { incidentDelivery, incidentDeliveryDeps, INCIDENT_PAGE_READY } from './incident-delivery';
import { NO_DELIVERY } from './incident-functions';
import { incidentWebhook, webhooksOnFor } from './incident-webhook';
import { incidentStore } from './incidents-store';
import { engineOn } from './look-wiring';
import {
  deliveryWorld,
  MANAGER,
  ON as INCIDENTS_ON,
  OWNER,
  PEPPER,
  SLACK_URL,
  type DeliveryWorld,
} from './test-support/delivery-world';
import { HOST } from './test-support/looks-world';
import { WEBHOOK_TIMEOUT_MS, webhookPoster, type PostDeps } from './webhook-post';
import { verifyWebhook } from './webhook-sign';

const ON = { ...INCIDENTS_ON, V2_WEBHOOKS_AND_DEPLOY_HOOKS: '1' };
const PUBLIC = '93.184.216.34';
const SECRET = `cmwh_${'s'.repeat(43)}`;
const HOOK_URL = 'https://hooks.lab.crawlmouse.com/in/hookPath?k=hookQuery';
const OURS_URL = 'https://ours.lab.crawlmouse.com/in/oursPath';
const ANN = 'ann@client.test';
const NOT_TOLD = 'suppressed client_not_told email';
const MINUTE = 60_000;

type Reply = number | 'silent' | 'lost' | { status: number; location: string };
interface Request {
  host: string;
  path: string;
  headers: Record<string, string>;
  body: Buffer;
}

let w: DeliveryWorld;
/** What the receiver answers, in order; 200 once the list is empty. */
let replies: Reply[];
/** The addresses each name resolves to. */
let dns: string[];
let requests: Request[];
/** Attempts that reached `https.request`, refused by its lookup or not. */
let dialled: number;

beforeAll(async () => {
  w = await deliveryWorld();
}, 120_000);
beforeEach(async () => {
  await w.fresh();
  await w.tier('agency');
  w.env = { ...ON };
  replies = [];
  dns = [PUBLIC];
  requests = [];
  dialled = 0;
});
afterEach(() => vi.restoreAllMocks());
afterAll(async () => {
  await w?.db.close();
});

const request: PostDeps['request'] = (options, onResponse) => {
  dialled += 1;
  const req = new EventEmitter() as ClientRequest;
  req.end = ((body: Buffer) => {
    options.lookup!(options.hostname!, {}, (error) => {
      if (error) return void req.emit('error', error);
      const { hostname, path, headers } = options;
      requests.push({
        host: hostname!,
        path: path!,
        headers: headers as Record<string, string>,
        body,
      });
      const reply = replies.shift() ?? 200;
      if (reply === 'lost') {
        return void req.emit('error', Object.assign(new Error(HOOK_URL), { code: 'ECONNRESET' }));
      }
      if (reply === 'silent') {
        const { signal } = options;
        const abort = () => req.emit('error', signal!.reason);
        return void (signal!.aborted ? abort() : signal!.addEventListener('abort', abort));
      }
      const status = typeof reply === 'number' ? reply : reply.status;
      const location = typeof reply === 'number' ? {} : { location: reply.location };
      const res = Object.assign(new EventEmitter(), {
        statusCode: status,
        headers: location,
        destroy: () => undefined,
      });
      onResponse(res as unknown as IncomingMessage);
    });
    return req;
  }) as ClientRequest['end'];
  return req;
};

type Sb = DeliveryWorld['sb'];
const deliveryOver = (sb: Sb) => ({
  ...w.deps({}, sb).delivery,
  ...incidentWebhook({
    on: webhooksOnFor({ env: w.env, engineOn }, sb),
    sb,
    pepper: PEPPER,
    post: webhookPoster({ request, resolve: async () => dns }),
    now: () => new Date(w.clock),
  }),
});
const deliver = (id: string, sb: Sb = w.sb) =>
  incidentDelivery(w.deps({ delivery: deliveryOver(sb) }, sb)).deliver(
    w.accountId,
    id,
    'hourly_robots_read',
  );

const PARTS = buildFiveParts({
  what_changed: 'The page "<!channel> Tea & cake" lost most of its text',
  where: '/tea',
  likely_cause: 'internal-cause',
  next_step: 'internal-step',
  what_tested: 'internal-test',
});
const at = () => new Date(w.clock).toISOString();
const store = () => incidentStore({ env: ON, engineOn }, w.sb, w.accountId);
async function open(path = '/') {
  const cause_key = JSON.stringify(['text', null, 300, path]);
  const seen = new Date(w.clock - 2 * MINUTE).toISOString();
  const answer = await store().confirmed(
    recordSighting({ site_id: w.siteId, cause_key, level: 'urgent' }, '/', seen),
    { at: at(), timed_out: false, status: 200, sees_condition: true },
    PARTS,
  );
  if (answer.outcome !== 'confirmed' || answer.answer.step !== 'open') throw new Error('not open');
  return answer.answer.incident.id;
}
const recover = (id: string) => store().recover(id, at());

async function webhook(siteId: string | null, url = HOOK_URL, accountId = w.accountId) {
  const [row] = await w.rows(
    `select public.save_webhook_destination($1, $2, 'Hook', $3, $4) ->> 'id' as id`,
    [accountId, siteId, url, SECRET],
  );
  return row!.id as string;
}
/** The site's own webhook, on its client's route. */
async function routed(contacts: string[] = []) {
  const id = await webhook(w.siteId);
  await w.route({ webhookId: id, contacts });
  return id;
}
/** The one webhook row of a message. */
async function ledger(incidentId: string, kind = 'opened') {
  const rows = await w.rows(
    `select id, status, reason, error_code, http_status, attempts, next_retry_at, sent_at
       from public.incident_deliveries
      where incident_id = $1 and message_kind = $2 and channel = 'webhook'`,
    [incidentId, kind],
  );
  expect(rows).toHaveLength(1);
  return rows[0]!;
}
const mailed = () => w.mails.map((m) => m.to).sort();

describe('a webhook that is accepted', () => {
  it('is one signed POST of the message alone, and the row is sent with the status', async () => {
    await routed();
    replies = [204];
    const id = await open('/tea');
    await deliver(id);
    await deliver(id);
    expect(requests).toHaveLength(1);
    const [{ host, path, headers, body }] = requests as [Request];
    expect([host, path]).toEqual(['hooks.lab.crawlmouse.com', '/in/hookPath?k=hookQuery']);
    expect(JSON.parse(body.toString())).toEqual({
      event: 'opened',
      incident_id: id,
      site_id: w.siteId,
      site_host: HOST,
      level: 'urgent',
      description: 'The page "&lt;!channel&gt; Tea &amp; cake" lost most of its text',
      opened_at: at(),
      recovered_at: null,
    });

    const row = await ledger(id);
    expect(row).toMatchObject({
      status: 'sent',
      http_status: 204,
      attempts: 1,
      reason: null,
      error_code: null,
      next_retry_at: null,
    });
    expect(row.sent_at).not.toBeNull();
    const got = {
      timestamp: headers['X-Crawlmouse-Timestamp']!,
      signature: headers['X-Crawlmouse-Signature']!,
      body,
    };
    const now = new Date(w.clock);
    expect(headers['X-Crawlmouse-Delivery']).toBe(row.id);
    expect(verifyWebhook(SECRET, got, now)).toBe(true);
    expect(verifyWebhook(`${SECRET}x`, got, now)).toBe(false);
    expect(verifyWebhook(SECRET, { ...got, body: Buffer.concat([body, body]) }, now)).toBe(false);
  });

  it('is told of the recovery too, with both times', async () => {
    await routed();
    const id = await open();
    const opened_at = at();
    await deliver(id);
    w.clock += 72 * MINUTE;
    await recover(id);
    await deliver(id);
    expect(requests).toHaveLength(2);
    expect(JSON.parse(requests[1]!.body.toString())).toMatchObject({
      event: 'recovered',
      opened_at,
      recovered_at: at(),
    });
    expect(await ledger(id, 'recovered')).toMatchObject({ status: 'sent', http_status: 200 });
  });
});

describe('the time of the last message delivered, on the destination', () => {
  const noted = async (id: string) => {
    const [row] = await w.rows(
      `select last_delivered_at, last_http_status, consecutive_failures
         from public.webhook_destinations where id = $1`,
      [id],
    );
    const { last_delivered_at: when, ...rest } = row!;
    return { ...rest, at: when === null ? null : new Date(when as string).toISOString() };
  };

  it('is the problem’s, then the recovery’s, and a failed one leaves it', async () => {
    const other = await webhook(null, OURS_URL);
    const hook = await routed();
    await w.rows(`update public.webhook_destinations set consecutive_failures = 2 where id = $1`, [
      hook,
    ]);
    replies = [204, 404];
    const id = await open();
    await deliver(id);
    const first = { at: at(), last_http_status: 204, consecutive_failures: 0 };
    expect(await noted(hook)).toEqual(first);
    w.clock += 72 * MINUTE;
    const failing = await open('/tea');
    await deliver(failing);
    expect(await noted(hook)).toEqual(first);
    await recover(id);
    await deliver(id);
    expect(await noted(hook)).toEqual({ ...first, at: at(), last_http_status: 200 });
    expect((await noted(other)).at).toBeNull();
  });

  it('that cannot be written leaves the message sent', async () => {
    const hook = await webhook(null);
    const down = w.client({
      before: async (call) => {
        if (call.some((c) => c[0] === 'update') && call[0]![1] === 'webhook_destinations') {
          throw new Error('not answering');
        }
      },
    });
    const id = await open();
    await deliver(id, down);
    expect(await ledger(id)).toMatchObject({ status: 'sent', attempts: 1 });
    expect((await noted(hook)).at).toBeNull();
  });
});

describe('an address that is refused', () => {
  /** Puts a URL in the Vault behind the save, which refuses most of these itself. */
  const store = (hookId: string, url: string) =>
    w.rows(`update vault.secrets set secret = $1 where name = $2`, [url, `webhook_url:${hookId}`]);
  const isRefused = async (reason: string) => {
    const id = await open();
    expect(await deliver(id)).toMatchObject({ again: null });
    expect(requests).toEqual([]);
    expect(await ledger(id)).toMatchObject({
      status: 'failed',
      reason,
      error_code: reason,
      http_status: null,
      attempts: 1,
      next_retry_at: null,
    });
    expect(mailed()).toEqual([MANAGER, OWNER]);
  };

  it.each([
    'https://127.0.0.1/x',
    'https://localhost/x',
    'https://10.0.0.1/x',
    'https://172.16.0.1/x',
    'https://192.168.1.1/x',
    'https://169.254.0.1/x',
    'https://169.254.169.254/latest',
    'https://metadata.google.internal/x',
    'https://[::1]/x',
    'https://[fd00::1]/x',
    'https://[fe80::1]/x',
    'http://hooks.lab.crawlmouse.com/x',
    'not an address',
  ])('%s: no request, and the ledger says so', async (url) => {
    await store(await routed(), url);
    await isRefused('url_refused');
    expect(dialled).toBe(0);
  });

  it.each([['127.0.0.1'], ['10.1.2.3'], ['169.254.169.254'], ['::1'], ['fd00::1'], ['fe80::1']])(
    'a public name that resolves to %s: no request',
    async (ip) => {
      await routed();
      dns = [PUBLIC, ip];
      await isRefused('address_refused');
    },
  );

  it('is looked up again on every attempt', async () => {
    await routed();
    replies = [503];
    const id = await open();
    await deliver(id);
    expect(requests).toHaveLength(1);
    dns = ['10.0.0.1'];
    w.clock += 3 * MINUTE;
    expect(await deliver(id)).toMatchObject({ failed: 1, again: null });
    expect(requests).toHaveLength(1);
    expect(await ledger(id)).toMatchObject({ reason: 'address_refused', attempts: 2 });
  });
});

describe('a try that fails', () => {
  it.each<[Reply, string, string, number | null]>([
    [{ status: 302, location: 'https://127.0.0.1/' }, 'redirect', 'http_302', 302],
    [{ status: 307, location: OURS_URL }, 'redirect', 'http_307', 307],
    [400, 'http_error', 'http_400', 400],
    [404, 'http_error', 'http_404', 404],
    [410, 'http_error', 'http_410', 410],
    ['lost', 'network', 'network', null],
  ])('with %j is stored and never repeated', async (reply, reason, error_code, http_status) => {
    await routed();
    replies = [reply];
    const id = await open();
    expect(await deliver(id)).toMatchObject({ sent: 2, failed: 1, again: null });
    w.clock += 120 * MINUTE;
    await deliver(id);
    expect(requests).toHaveLength(1);
    expect(await ledger(id)).toMatchObject({
      status: 'failed',
      reason,
      error_code,
      http_status,
      attempts: 1,
      next_retry_at: null,
      sent_at: null,
    });
  });

  it('at the ten-second limit is a timeout, and is not repeated', async () => {
    expect(WEBHOOK_TIMEOUT_MS).toBe(10_000);
    const limit = new AbortController();
    const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(limit.signal);
    await routed();
    replies = ['silent'];
    const id = await open();
    const going = deliver(id);
    await vi.waitFor(() => expect(requests).toHaveLength(1));
    limit.abort();
    expect(await going).toMatchObject({ failed: 1, again: null });
    expect(timeout.mock.calls).toEqual([[10_000]]);
    w.clock += 120 * MINUTE;
    await deliver(id);
    expect(requests).toHaveLength(1);
    expect(await ledger(id)).toMatchObject({
      status: 'failed',
      reason: 'timeout',
      attempts: 1,
      next_retry_at: null,
    });
  });

  it.each([429, 500, 503, 599])(
    'with %i is repeated after 3, 10, 30 and 60 minutes under one id, five times in all',
    async (status) => {
      await routed();
      replies = Array(9).fill(status);
      const id = await open();
      for (const [n, minutes] of [3, 10, 30, 60, null].entries()) {
        const again = minutes === null ? null : new Date(w.clock + minutes * MINUTE).toISOString();
        expect(await deliver(id)).toMatchObject({ failed: 1, again });
        const row = await ledger(id);
        expect(row).toMatchObject({
          status: 'failed',
          reason: 'http_error',
          error_code: `http_${status}`,
          http_status: status,
          attempts: n + 1,
        });
        expect(row.next_retry_at === null).toBe(again === null);
        if (minutes === null) break;
        // Not before it is due.
        w.clock += minutes * MINUTE - 1;
        await deliver(id);
        expect(requests).toHaveLength(n + 1);
        w.clock += 1;
      }
      w.clock += 24 * 60 * MINUTE;
      await deliver(id);
      expect(requests).toHaveLength(5);
      const { id: rowId } = await ledger(id);
      expect(requests.map((r) => r.headers['X-Crawlmouse-Delivery'])).toEqual(Array(5).fill(rowId));
      // Each attempt is signed at its own time.
      expect(new Set(requests.map((r) => r.headers['X-Crawlmouse-Timestamp'])).size).toBe(5);
      expect(mailed()).toEqual([MANAGER, OWNER]);
    },
  );

  it('and then succeeds is sent, once', async () => {
    await routed();
    replies = [500, 200];
    const id = await open();
    await deliver(id);
    w.clock += 3 * MINUTE;
    expect(await deliver(id)).toMatchObject({ sent: 1, again: null });
    expect(await ledger(id)).toMatchObject({ status: 'sent', http_status: 200, attempts: 2 });
  });
});

describe('a destination that is not this message’s', () => {
  /** The function's answer changed, as a client over the same database. */
  const answering = (change: (row: Record<string, unknown>) => unknown[]): Sb => {
    const rpc = async (fn: string, args: Record<string, unknown>) => {
      const { data, error } = await w.sb.rpc(fn, args);
      if (fn !== 'read_webhook_destination_for_sending' || error) return { data, error };
      return { data: (data as Record<string, unknown>[]).flatMap(change), error };
    };
    return { from: (table: string) => w.sb.from(table), rpc } as unknown as Sb;
  };

  it.each<[string, string, () => Sb]>([
    [
      'of another account',
      'wrong_destination',
      () => answering((r) => [{ ...r, account_id: w.other.accountId }]),
    ],
    [
      'of another site',
      'wrong_destination',
      () => answering((r) => [{ ...r, site_id: w.other.siteId }]),
    ],
    [
      'not the one whose hash the row has',
      'wrong_destination',
      () => answering((r) => [{ ...r, destination_id: w.siteId }]),
    ],
    ['gone since it was chosen', 'destination_gone', () => answering(() => [])],
    [
      'answered in another shape',
      'destination_unreadable',
      () => answering((r) => [{ ...r, signing_secret: null }]),
    ],
    [
      'that cannot be read',
      'destination_unreadable',
      () =>
        w.client({
          before: async (call) => {
            if (call[0]![1] === 'read_webhook_destination_for_sending') throw new Error(HOOK_URL);
          },
        }),
    ],
  ])('%s is refused', async (_, reason, sbOf) => {
    await routed();
    const id = await open();
    expect(await deliver(id, sbOf())).toMatchObject({ sent: 2, failed: 1, again: null });
    expect(dialled).toBe(0);
    expect(await ledger(id)).toMatchObject({ status: 'failed', reason, attempts: 1 });
  });

  it('is asked for by account, site and id, and the Vault by nobody else', async () => {
    const hook = await routed();
    const log: unknown[][][] = [];
    await deliver(await open(), w.client({ log: log as never }));
    const reads = log.filter((call) => call[0]![1] === 'read_webhook_destination_for_sending');
    expect(reads.map((call) => call[0])).toEqual([
      [
        'rpc',
        'read_webhook_destination_for_sending',
        { p_account: w.accountId, p_site: w.siteId, p_destination: hook },
      ],
    ]);
    expect(JSON.stringify(log)).not.toMatch(/vault/i);
  });

  it('off when the message is planned is stored as not sent', async () => {
    const hook = await routed();
    await w.rows(`update public.webhook_destinations set enabled = false where id = $1`, [hook]);
    const id = await open();
    await deliver(id);
    expect(dialled).toBe(0);
    expect(await ledger(id)).toMatchObject({
      status: 'suppressed',
      reason: 'webhook_off',
      attempts: 0,
    });
  });

  it.each([
    ['off', 'webhook_off', `update public.webhook_destinations set enabled = false where id = $1`],
    ['deleted', 'recipient_gone', `delete from public.webhook_destinations where id = $1`],
  ])('%s before the recovery is stored as not sent', async (_, reason, sql) => {
    const hook = await routed();
    const id = await open();
    await deliver(id);
    if (reason === 'recipient_gone') await w.rows(`delete from public.client_alert_routes`);
    await w.rows(sql, [hook]);
    await recover(id);
    expect(await deliver(id)).toMatchObject({ sent: 2, suppressed: 1, again: null });
    expect(requests).toHaveLength(1);
    expect(await ledger(id, 'recovered')).toMatchObject({ status: 'suppressed', reason });
  });

  it('not readable at the recovery fails, and is not repeated', async () => {
    await routed();
    const id = await open();
    await deliver(id);
    await recover(id);
    const down = w.client({
      before: async (call) => {
        if (call[0]![1] === 'client_alert_routes') throw new Error('not answering');
      },
    });
    expect(await deliver(id, down)).toMatchObject({ sent: 2, failed: 1, again: null });
    expect(await ledger(id, 'recovered')).toMatchObject({ reason: 'client_route_unreadable' });
    expect(requests).toHaveLength(1);
  });
});

describe('who is told', () => {
  const hosts = () => requests.map((r) => r.host);

  it('the route’s own webhook in place of the account’s channels, and the agency still', async () => {
    await webhook(null, OURS_URL);
    await routed([ANN]);
    const id = await open();
    await deliver(id);
    expect(hosts()).toEqual(['hooks.lab.crawlmouse.com']);
    expect(mailed()).toEqual([ANN, MANAGER, OWNER]);
    expect(w.posts).toEqual([]);
  });

  it('the account’s webhook when the route has no channel', async () => {
    await webhook(null, OURS_URL);
    await w.route({ contacts: [ANN] });
    await deliver(await open());
    expect(hosts()).toEqual(['ours.lab.crawlmouse.com']);
    expect(mailed()).toEqual([ANN, MANAGER, OWNER]);
  });

  it('nobody in place of a webhook that failed', async () => {
    await webhook(null, OURS_URL);
    await routed();
    replies = [404];
    const id = await open();
    await deliver(id);
    await deliver(id);
    expect(hosts()).toEqual(['hooks.lab.crawlmouse.com']);
    expect(w.posts).toEqual([]);
    expect(await w.told(id)).toEqual([
      'failed http_error webhook',
      'sent email',
      'sent email',
      NOT_TOLD,
    ]);
    // It was not told of the problem, so it is not told that it ended.
    await recover(id);
    await deliver(id);
    expect(requests).toHaveLength(1);
    expect(await w.told(id, 'recovered')).toEqual(['sent email', 'sent email']);
  });

  it('no recovery to a webhook whose recoveries are off, stored as recovery_off; everyone else is told', async () => {
    await webhook(null, OURS_URL);
    const hook = await routed([ANN]);
    const id = await open();
    await deliver(id);
    expect(await w.told(id)).toEqual(['sent email', 'sent email', 'sent email', 'sent webhook']);
    await w.rows(`update public.webhook_destinations set include_recovery = false where id = $1`, [
      hook,
    ]);
    await recover(id);
    await deliver(id);
    await deliver(id);
    expect(hosts()).toEqual(['hooks.lab.crawlmouse.com']);
    expect(w.posts).toEqual([]);
    expect(await ledger(id, 'recovered')).toMatchObject({
      status: 'suppressed',
      reason: 'recovery_off',
      attempts: 0,
      next_retry_at: null,
      sent_at: null,
    });
    expect(await w.told(id, 'recovered')).toEqual([
      'sent email',
      'sent email',
      'sent email',
      'suppressed recovery_off webhook',
    ]);
  });

  it('of a recovery, the webhook that was told, whatever the route is now', async () => {
    await webhook(null, OURS_URL);
    const id = await open();
    await deliver(id);
    await routed();
    await recover(id);
    await deliver(id);
    expect(hosts()).toEqual(['ours.lab.crawlmouse.com', 'ours.lab.crawlmouse.com']);
    expect(w.posts.map((p) => p.url)).toEqual([SLACK_URL, SLACK_URL]);
  });
});

describe('a Pro account’s own webhook (issue #776)', () => {
  const TOLD = ['sent email', 'sent email', 'sent slack'];
  const events = () => requests.map((r) => JSON.parse(r.body.toString()).event);
  const isSigned = ({ headers, body }: Request) =>
    verifyWebhook(
      SECRET,
      {
        timestamp: headers['X-Crawlmouse-Timestamp']!,
        signature: headers['X-Crawlmouse-Signature']!,
        body,
      },
      new Date(w.clock),
    );
  const set = (id: string, column: 'enabled' | 'include_recovery', to: boolean) =>
    w.rows(`update public.webhook_destinations set ${column} = $2 where id = $1`, [id, to]);
  const asTold = () => {
    expect(mailed()).toEqual([MANAGER, OWNER]);
    expect(w.posts.map((p) => p.url)).toEqual([SLACK_URL]);
  };
  /** A client on which reading `webhook_destinations` fails: each time, or the nth time alone. */
  const unreadable = (nth?: number) => {
    let reads = 0;
    return w.client({
      before: async (call) => {
        if (call[0]![1] !== 'webhook_destinations') return;
        reads += 1;
        if (nth === undefined || reads === nth) throw new Error('not answering');
      },
    });
  };
  /** No seat takes alert email and no rule names Slack, so the webhook is the only destination. */
  const alone = async () => {
    await w.rows(`update public.alert_rules set channels = '{email}'`);
    await w.rows(`update public.seats set alert_channels = '{}'`);
  };
  beforeEach(() => w.tier('pro'));

  it('is told of the problem and of its end, signed, once each however often it is called', async () => {
    await webhook(null);
    const id = await open();
    expect(await deliver(id)).toEqual({ sent: 4, failed: 0, suppressed: 0, again: null });
    await Promise.all([deliver(id), deliver(id)]);
    expect(events()).toEqual(['opened']);
    expect(isSigned(requests[0]!)).toBe(true);
    asTold();
    expect(await w.told(id)).toEqual([...TOLD, 'sent webhook']);
    expect(requests[0]!.headers['X-Crawlmouse-Delivery']).toBe((await ledger(id)).id);

    w.clock += 72 * MINUTE;
    await recover(id);
    await deliver(id);
    await Promise.all([deliver(id), deliver(id)]);
    expect(events()).toEqual(['opened', 'recovered']);
    expect(isSigned(requests[1]!)).toBe(true);
    expect(await w.told(id, 'recovered')).toEqual([...TOLD, 'sent webhook']);
    expect(requests[1]!.headers['X-Crawlmouse-Delivery']).toBe((await ledger(id, 'recovered')).id);
  });

  it('is repeated after a 503 under one id, and email and Slack are not', async () => {
    await webhook(null);
    replies = [503];
    const id = await open();
    const again = new Date(w.clock + 3 * MINUTE).toISOString();
    expect(await deliver(id)).toMatchObject({ sent: 3, failed: 1, again });
    w.clock += 3 * MINUTE;
    expect(await deliver(id)).toEqual({ sent: 1, failed: 0, suppressed: 0, again: null });
    const row = await ledger(id);
    expect(row).toMatchObject({ status: 'sent', attempts: 2 });
    expect(requests.map((r) => r.headers['X-Crawlmouse-Delivery'])).toEqual([row.id, row.id]);
    asTold();
  });

  it('with recoveries off is told of the problem alone', async () => {
    await set(await webhook(null), 'include_recovery', false);
    const id = await open();
    await deliver(id);
    await recover(id);
    await deliver(id);
    await deliver(id);
    expect(events()).toEqual(['opened']);
    expect(await w.told(id, 'recovered')).toEqual([...TOLD, 'suppressed recovery_off webhook']);
  });

  it.each([['{email}'], ['{slack}']])(
    'needs one rule that is on, naming any channel: %s',
    async (channels) => {
      await webhook(null);
      await w.rows(`update public.alert_rules set channels = $1`, [channels]);
      await deliver(await open());
      expect(events()).toEqual(['opened']);
      expect(mailed()).toEqual(channels === '{email}' ? [MANAGER, OWNER] : []);
      expect(w.posts).toHaveLength(channels === '{slack}' ? 1 : 0);
    },
  );

  it('is not told, and nobody is, when every rule is off', async () => {
    await webhook(null);
    await w.rows(`update public.alert_rules set enabled = false`);
    const id = await open();
    await deliver(id);
    expect(dialled).toBe(0);
    expect(await w.told(id)).toEqual([]);
  });

  it('at a refused address gets no request, and the ledger says so', async () => {
    const hook = await webhook(null);
    await w.rows(`update vault.secrets set secret = 'https://169.254.169.254/x' where name = $1`, [
      `webhook_url:${hook}`,
    ]);
    const id = await open();
    expect(await deliver(id)).toMatchObject({ sent: 3, failed: 1, again: null });
    expect(await ledger(id)).toMatchObject({ status: 'failed', reason: 'url_refused' });
    expect(dialled).toBe(0);

    await w.rows(`update vault.secrets set secret = $1 where name = $2`, [
      HOOK_URL,
      `webhook_url:${hook}`,
    ]);
    dns = ['10.0.0.1'];
    const next = await open('/next');
    await deliver(next);
    expect(await ledger(next)).toMatchObject({ status: 'failed', reason: 'address_refused' });
    expect(requests).toEqual([]);
  });

  it.each<[string, () => Promise<unknown>]>([
    ['none', async () => undefined],
    ['one that is off', async () => set(await webhook(null), 'enabled', false)],
    ['one of this site’s alone', () => webhook(w.siteId)],
    ['one of another site’s', async () => webhook(await w.addSite('two.lab.crawlmouse.com'))],
    [
      'another account’s',
      async () => {
        await w.rows(
          `update public.accounts set state = 'pro', tier = 'pro', trial_variant = null,
             trial_ends_at = null, current_subscription_id = 'sub_other',
             state_history = state_history || jsonb_build_object('state', 'pro', 'since', now())
            where id = $1`,
          [w.other.accountId],
        );
        await webhook(null, OURS_URL, w.other.accountId);
      },
    ],
  ])('%s: email and Slack are told as before, and no webhook', async (_, saved) => {
    await saved();
    const id = await open();
    expect(await deliver(id)).toEqual({ sent: 3, failed: 0, suppressed: 0, again: null });
    await recover(id);
    expect(await deliver(id)).toEqual({ sent: 3, failed: 0, suppressed: 0, again: null });
    expect(dialled).toBe(0);
    expect([await w.told(id), await w.told(id, 'recovered')]).toEqual([TOLD, TOLD]);
  });

  it('is told, and no client is, when a route is left from Agency', async () => {
    await w.tier('agency');
    await webhook(null, OURS_URL);
    await routed([ANN]);
    await w.tier('pro');
    const id = await open();
    await deliver(id);
    expect(requests.map((r) => r.host)).toEqual(['ours.lab.crawlmouse.com']);
    asTold();
    expect(await w.told(id)).toEqual([...TOLD, 'sent webhook']);
  });

  it('turned off before the recovery is stored as not sent', async () => {
    const hook = await webhook(null);
    const id = await open();
    await deliver(id);
    await set(hook, 'enabled', false);
    await recover(id);
    await deliver(id);
    expect(events()).toEqual(['opened']);
    expect(await w.told(id, 'recovered')).toContain('suppressed recipient_gone webhook');
  });

  it('with the webhook switch off is stored as not sent', async () => {
    w.env = { ...INCIDENTS_ON };
    await webhook(null);
    const id = await open();
    expect(await deliver(id)).toEqual({ sent: 3, failed: 0, suppressed: 1, again: null });
    expect(dialled).toBe(0);
    expect(await w.told(id)).toContain('suppressed webhook_switch_off webhook');
  });

  it('that cannot be read holds up no other channel, and is told when called again', async () => {
    await webhook(null);
    const id = await open();
    await expect(deliver(id, unreadable())).rejects.toThrow('reading the account webhook');
    asTold();
    expect(await w.told(id)).toEqual(TOLD);
    expect(await deliver(id)).toEqual({ sent: 1, failed: 0, suppressed: 0, again: null });
    expect(events()).toEqual(['opened']);

    // Of a recovery there is a row to say so, and as on Agency it is not repeated.
    await recover(id);
    expect(await deliver(id, unreadable())).toMatchObject({ sent: 3, failed: 1, again: null });
    await deliver(id);
    expect(events()).toEqual(['opened']);
    expect(await w.told(id, 'recovered')).toContain('failed destination_unreadable webhook');
  });

  // An opening reads the webhook twice: to choose who is told, and for what their rows do not hold.
  it.each<[string, number | undefined, string[]]>([
    ['either time', undefined, []],
    ['the first time', 1, []],
    ['the second time', 2, ['pending webhook']],
  ])(
    'that is the only destination and cannot be read %s: rejects, and is told when called again',
    async (_, nth, stored) => {
      await webhook(null);
      await alone();
      const id = await open();
      await expect(deliver(id, unreadable(nth))).rejects.toThrow('reading the account webhook');
      expect([dialled, mailed(), w.posts]).toEqual([0, [], []]);
      expect(await w.told(id)).toEqual(stored);
      expect(await deliver(id)).toEqual({ sent: 1, failed: 0, suppressed: 0, again: null });
      expect(events()).toEqual(['opened']);
      expect(await w.told(id)).toEqual(['sent webhook']);
    },
  );

  it.each([1, 2])(
    'that cannot be read on read %i alone: the others are told, and it is when called again',
    async (nth) => {
      await webhook(null);
      const id = await open();
      await expect(deliver(id, unreadable(nth))).rejects.toThrow('reading the account webhook');
      asTold();
      expect(dialled).toBe(0);
      expect(await deliver(id)).toEqual({ sent: 1, failed: 0, suppressed: 0, again: null });
      asTold();
      expect(await w.told(id)).toEqual([...TOLD, 'sent webhook']);
    },
  );

  it('that is missing, off or set for no rule is no failure when nobody else is told', async () => {
    const nothing = { sent: 0, failed: 0, suppressed: 0, again: null };
    await alone();
    const id = await open();
    expect(await deliver(id)).toEqual(nothing);
    await set(await webhook(null), 'enabled', false);
    expect(await deliver(id)).toEqual(nothing);
    await w.rows(`update public.alert_rules set enabled = false`);
    expect(await deliver(id, unreadable())).toEqual(nothing);
    expect(await w.told(id)).toEqual([]);
  });
});

describe('a Free account with a webhook left from Pro (issue #776)', () => {
  beforeEach(async () => {
    await w.tier('pro');
    await webhook(null);
  });

  it('is told of no problem, and its webhook is not among those who can be told', async () => {
    const id = await open();
    await w.tier('free');
    expect(await deliver(id)).toEqual({ skip: 'free' });
    expect(dialled).toBe(0);
    expect(await w.told(id)).toEqual([]);
    const { everyone } = await w.deps().reach(w.accountId, w.siteId);
    expect(everyone.filter((r) => r.channel === 'webhook')).toEqual([]);
    const to = await w.deps().delivery.resolveDestinations(w.accountId, w.siteId, 'urgent');
    expect(to.filter((d) => d.channel === 'webhook')).toEqual([]);
  });

  it('is told of no recovery', async () => {
    const id = await open();
    await deliver(id);
    expect(requests).toHaveLength(1);
    await w.tier('free');
    await recover(id);
    expect(await deliver(id)).toEqual({ skip: 'free' });
    expect(requests).toHaveLength(1);
    expect(await w.told(id, 'recovered')).toEqual([]);
  });
});

describe('the switches', () => {
  it.each<[string, Record<string, string | undefined>]>([
    ['unset', { V2_WEBHOOKS_AND_DEPLOY_HOOKS: undefined }],
    ['at another value', { V2_WEBHOOKS_AND_DEPLOY_HOOKS: 'true' }],
    [
      'in preview for somebody else',
      {
        V2_WEBHOOKS_AND_DEPLOY_HOOKS: 'preview',
        V2_SPRINT_PREVIEW_USERS: '00000000-0000-4000-8000-000000000001',
      },
    ],
    [
      'in preview with a list that cannot be read',
      { V2_WEBHOOKS_AND_DEPLOY_HOOKS: 'preview', V2_SPRINT_PREVIEW_USERS: 'owner' },
    ],
  ])('webhooks %s: the row is suppressed, and the agency is told', async (_, env) => {
    w.env = { ...ON, ...env };
    await routed();
    const id = await open();
    expect(await deliver(id)).toMatchObject({ sent: 2, failed: 0, again: null });
    expect(dialled).toBe(0);
    expect(await ledger(id)).toMatchObject({
      status: 'suppressed',
      reason: 'webhook_switch_off',
      attempts: 0,
    });
    expect(mailed()).toEqual([MANAGER, OWNER]);
    // On again, that message stays unsent.
    w.env = { ...ON };
    await deliver(id);
    expect(dialled).toBe(0);
  });

  it('webhooks in preview for a user of the account: it is sent', async () => {
    w.env = {
      ...ON,
      V2_WEBHOOKS_AND_DEPLOY_HOOKS: 'preview',
      V2_SPRINT_PREVIEW_USERS: w.userId,
    };
    await routed();
    await deliver(await open());
    expect(requests).toHaveLength(1);
  });

  it('webhooks off when a retry is due: nothing more is sent', async () => {
    await routed();
    replies = [503];
    const id = await open();
    await deliver(id);
    w.env = { ...INCIDENTS_ON };
    w.clock += 3 * MINUTE;
    expect(await deliver(id)).toMatchObject({ sent: 0, failed: 0, again: null });
    expect(requests).toHaveLength(1);
    expect(await ledger(id)).toMatchObject({ status: 'failed', http_status: 503, attempts: 1 });
  });

  it('an unsent webhook takes none of the day’s three places', async () => {
    w.env = { ...INCIDENTS_ON };
    await w.rows(`update public.alert_rules set channels = '{slack}'`);
    await routed();
    for (const n of [1, 2, 3]) await deliver(await open(`/${n}`));
    w.env = { ...ON };
    const id = await open('/later');
    await deliver(id);
    expect(await ledger(id)).toMatchObject({ status: 'sent' });
  });

  it('incidents off: nothing is sent or stored', async () => {
    await routed();
    const id = await open();
    w.env = { V2_WEBHOOKS_AND_DEPLOY_HOOKS: '1' };
    expect(await deliver(id)).toEqual({ skip: 'off' });
    expect(dialled).toBe(0);
    expect(await w.told(id)).toEqual([]);
  });
});

describe('production’s wiring', () => {
  it('has the port set, honours the webhook switch, and has the incident page ready', async () => {
    const { delivery, pageReady } = incidentDeliveryDeps(ON, w.sb, engineOn);
    expect(delivery.sendWebhook).not.toBe(NO_DELIVERY.sendWebhook);
    expect(await delivery.webhooksOn!(w.accountId)).toBe(true);
    const off = incidentDeliveryDeps(INCIDENTS_ON, w.sb, engineOn).delivery;
    expect(await off.webhooksOn!(w.accountId)).toBe(false);
    expect([pageReady, INCIDENT_PAGE_READY]).toEqual([true, true]);
  });

  // Issue #778. The page's readiness is the shipped constant; mail, Slack and the webhook are local.
  it.each<[string, Record<string, string | undefined>]>([
    ['V2_INCIDENT_ALERTS off', { V2_INCIDENT_ALERTS: '0' }],
    ['V2_INCIDENT_ALERTS unset', { V2_INCIDENT_ALERTS: undefined }],
    ['V2_MONITORING_ENGINE off', { V2_MONITORING_ENGINE: '0' }],
    ['V2_MONITORING_ENGINE unset', { V2_MONITORING_ENGINE: undefined }],
  ])('with the page ready and %s, sends nothing; switched on, it sends', async (_, off) => {
    const run = (id: string) =>
      incidentDelivery(
        w.deps({ pageReady: INCIDENT_PAGE_READY, delivery: deliveryOver(w.sb) }),
      ).deliver(w.accountId, id, 'hourly_robots_read');
    const sent = () => ({ mails: mailed(), slack: w.posts.map((p) => p.url), webhooks: dialled });
    const once = { mails: [MANAGER, OWNER], slack: [SLACK_URL], webhooks: 1 };
    const twice = {
      mails: [MANAGER, MANAGER, OWNER, OWNER],
      slack: [SLACK_URL, SLACK_URL],
      webhooks: 2,
    };
    await webhook(null, OURS_URL);
    const id = await open();

    w.env = { ...ON, ...off };
    expect(await run(id)).toEqual({ skip: 'off' });
    expect(sent()).toEqual({ mails: [], slack: [], webhooks: 0 });
    expect(await w.told(id)).toEqual([]);
    w.env = { ...ON };
    expect(await run(id)).toMatchObject({ sent: 4, failed: 0 });
    expect(sent()).toEqual(once);

    await recover(id);
    w.env = { ...ON, ...off };
    expect(await run(id)).toEqual({ skip: 'off' });
    expect(sent()).toEqual(once);
    expect(await w.told(id, 'recovered')).toEqual([]);
    w.env = { ...ON };
    expect(await run(id)).toMatchObject({ sent: 4, failed: 0 });
    expect(sent()).toEqual(twice);
  });
});

it('no URL and no secret is in the ledger, a log line or an error', async () => {
  const lines: unknown[] = [];
  for (const m of ['log', 'warn', 'error', 'info'] as const) {
    vi.spyOn(console, m).mockImplementation((...args) => void lines.push(args));
  }
  await routed();
  for (const [n, reply] of ([200, 500, 'lost'] as Reply[]).entries()) {
    replies = [reply];
    await deliver(await open(`/${n}`));
  }
  const thrown = await deliver(
    await open('/thrown'),
    w.client({
      before: async (call) => {
        if (call[0]![1] === 'read_webhook_destination_for_sending') {
          throw new Error(`${HOOK_URL} ${SECRET}`);
        }
      },
    }),
  ).catch((e: unknown) => String(e));
  const rows = await w.rows(`select * from public.incident_deliveries`);
  expect(rows.filter((r) => r.channel === 'webhook').length).toBeGreaterThanOrEqual(3);
  const text = JSON.stringify([rows, lines, thrown]);
  for (const secret of ['hookPath', 'hookQuery', SECRET, 'https://']) {
    expect(text).not.toContain(secret);
  }
});
