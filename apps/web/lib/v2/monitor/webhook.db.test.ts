import { randomUUID } from 'node:crypto';
import type { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { postgrestOver } from '../../../__tests__/helpers/postgrest-pglite';
import { accountOf, doorDb, signUp } from '../../../__tests__/v2/_lib/door-pglite';
import { readDeliveries } from '../record/read-deliveries';
import { onForAccount } from '../sprint-preview';
import { webhooksAndDeployHooks } from '../sprint-flags';
import { nextDigestAt, planDigest, planOpened, planRecovered, planTest } from './delivery-rules';
import { buildFiveParts, FIVE_PARTS } from './five-parts';
import type { Incident, Level } from './incidents';
import { addWebhookTables, memoryVault } from './test-support/webhook-world';
import {
  BACKOFF_MS,
  CLAIM_MS,
  deliverWebhook,
  destinationFor,
  DIGEST_MAX,
  MAX_ATTEMPTS,
  refusalOf,
  retryWebhook,
  webhookBody,
  webhookTarget,
  type WebhookDeps,
  type WebhookMessage,
  type WebhookRetry,
} from './webhook';
import type { PostResult } from './webhook-post';
import { newSigningSecret, verifyWebhook } from './webhook-sign';
import { supabaseWebhookStore } from './webhook-store';

// The sender of issue #659 over PGlite: every migration, then the issue's two tables. The network is a
// function that keeps what it was given, the Vault is in memory and the clock is set by hand.

const START = Date.parse('2026-12-01T10:00:00.000Z');
const PEPPER = 'p'.repeat(32);

let db: PGlite;
let mem: ReturnType<typeof memoryVault>;
beforeAll(async () => {
  db = await doorDb();
  await addWebhookTables(db);
  mem = memoryVault(() => db);
}, 300_000);
afterAll(async () => db.close());

let clock: number;
let env: Record<string, string>;
let answers: PostResult[];
let posts: { url: string; body: Buffer; headers: Record<string, string> }[];
let retries: WebhookRetry[];
let logs: string[];
let messages: Map<string, WebhookMessage>;

beforeEach(() => {
  clock = START;
  env = { V2_WEBHOOKS_AND_DEPLOY_HOOKS: '1' };
  answers = [];
  posts = [];
  retries = [];
  logs = [];
  messages = new Map();
});

const OK: PostResult = { ok: true, httpStatus: 200 };
const DOWN: PostResult = {
  ok: false,
  httpStatus: 500,
  reason: 'http_error',
  errorCode: 'http_500',
};

function depsOver(over: Partial<WebhookDeps> = {}): WebhookDeps {
  const sb = postgrestOver(db);
  return {
    on: (accountId) => onForAccount(webhooksAndDeployHooks(env), env, sb, accountId),
    store: supabaseWebhookStore(sb),
    vault: mem.vault,
    post: async (url, body, headers) => {
      posts.push({ url, body, headers: { ...headers } });
      return answers.shift() ?? OK;
    },
    scheduler: { schedule: async (r) => void retries.push(r) },
    message: async (d) =>
      d.message_kind === 'test' ? { kind: 'test' } : (messages.get(d.incident_id ?? '') ?? null),
    pepper: PEPPER,
    now: () => new Date(clock),
    log: (event, fields) => void logs.push(JSON.stringify({ event, ...fields })),
    ...over,
  };
}

const run = async (sql: string, params: unknown[] = []) =>
  (await db.query<Record<string, unknown>>(sql, params)).rows;

const setTier = (accountId: string, tier: 'free' | 'pro' | 'agency') =>
  run(
    `update public.accounts set state = $2, tier = $2, trial_variant = null, trial_ends_at = null,
       current_subscription_id = $3,
       state_history = state_history || jsonb_build_object('state', $2::text) where id = $1`,
    [accountId, tier, tier === 'free' ? null : `sub_${accountId}`],
  );

async function account(tier: 'free' | 'pro' | 'agency' = 'pro') {
  const userId = await signUp(db, `${randomUUID()}@example.test`);
  const accountId = (await accountOf(db, userId)).id;
  await setTier(accountId, tier);
  const site = async () =>
    (
      await run(`insert into public.sites (account_id, host) values ($1, $2) returning id`, [
        accountId,
        `${randomUUID().slice(0, 8)}.lab.crawlmouse.com`,
      ])
    )[0]!.id as string;
  return { userId, accountId, siteId: await site(), site };
}

async function webhook(
  accountId: string,
  siteId: string | null,
  over: { enabled?: boolean; minLevel?: Level; includeRecovery?: boolean } = {},
) {
  const signingSecret = newSigningSecret();
  const saved = await mem.vault.save({
    accountId,
    siteId,
    destinationId: null,
    url: `https://r.lab.crawlmouse.com/${randomUUID()}`,
    signingSecret,
    label: 'Ops channel',
    enabled: null,
    minLevel: null,
    includeRecovery: null,
    ...over,
  });
  expect(saved.created).toBe(true);
  const row = (await depsOver().store.destinations(accountId)).find((d) => d.id === saved.id)!;
  return {
    row,
    signingSecret,
    url: mem.secrets.get(row.id)!.url,
    to: destinationFor(depsOver(), row),
  };
}

/**
 * An incident, stored as the incident store stores it: since the incidents migration reached main,
 * a delivery's incident_id references public.incidents.
 */
const incident = async (siteId: string, level: Level = 'urgent'): Promise<Incident> => {
  const i: Incident = {
    id: randomUUID(),
    site_id: siteId,
    cause_key: 'robots',
    level,
    opened_at: new Date(START).toISOString(),
    last_seen_at: new Date(START).toISOString(),
    acknowledged_at: null,
    closed_at: null,
    close_reason: null,
  };
  // At most one open incident per site and cause: an earlier one on this site is closed first.
  await run(
    "update public.incidents set closed_at = greatest(opened_at, $2::timestamptz), close_reason = 'recovered' where site_id = $1 and cause_key = $3 and closed_at is null",
    [i.site_id, i.opened_at, i.cause_key],
  );
  await run(
    'insert into public.incidents (id, site_id, opened_at, last_seen_at, level, cause_key) values ($1, $2, $3, $4, $5, $6)',
    [i.id, i.site_id, i.opened_at, i.last_seen_at, i.level, i.cause_key],
  );
  return i;
};

const PARTS = buildFiveParts({
  what_changed: 'GPTBot is now blocked.',
  where: 'robots.txt',
  likely_cause: 'A new rule.',
  next_step: 'Remove the rule.',
  what_tested: 'One read, and a second two minutes later.',
});
const MESSAGE: WebhookMessage = { kind: 'incident', parts: PARTS };
const nowIso = () => new Date(clock).toISOString();

/** An urgent incident planned to a destination, its message kept for retries. */
function opened(i: Incident, accountId: string, to: ReturnType<typeof destinationFor>) {
  messages.set(i.id, MESSAGE);
  return planOpened({ step: 'open', incident: i }, accountId, [to], nowIso())[0]!;
}

const rowsOf = (accountId: string) =>
  run(`select * from public.incident_deliveries where account_id = $1 order by created_at`, [
    accountId,
  ]);

const verifies = (secret: string, p: (typeof posts)[number], body: Buffer = p.body) =>
  verifyWebhook(
    secret,
    {
      timestamp: p.headers['X-Crawlmouse-Timestamp']!,
      signature: p.headers['X-Crawlmouse-Signature']!,
      body,
    },
    new Date(clock),
  );

describe('signing', () => {
  it('G1: an incident is its five parts and identifiers, signed over the exact body and the timestamp', async () => {
    const a = await account();
    const w = await webhook(a.accountId, null);
    const i = await incident(a.siteId);
    expect(await deliverWebhook(depsOver(), opened(i, a.accountId, w.to), MESSAGE)).toEqual({
      outcome: 'sent',
    });
    const [row] = await rowsOf(a.accountId);
    expect(posts).toHaveLength(1);
    expect(posts[0]!.url).toBe(w.url);
    expect(JSON.parse(posts[0]!.body.toString())).toEqual({
      delivery_id: row!.id,
      message_kind: 'opened',
      level: 'urgent',
      site_id: a.siteId,
      incident_id: i.id,
      created_at: nowIso(),
      ...PARTS,
    });
    expect(posts[0]!.headers['X-Crawlmouse-Delivery']).toBe(row!.id);
    expect(posts[0]!.headers['X-Crawlmouse-Timestamp']).toBe(String(START / 1000));
    expect(verifies(w.signingSecret, posts[0]!)).toBe(true);
    expect(row).toMatchObject({ status: 'sent', attempts: 1, http_status: 200, reason: null });
  });

  it('G2 and G3: a changed byte, a changed timestamp or another secret does not verify', async () => {
    const a = await account();
    const w = await webhook(a.accountId, null);
    await deliverWebhook(depsOver(), opened(await incident(a.siteId), a.accountId, w.to), MESSAGE);
    const p = posts[0]!;
    const changed = Buffer.from(p.body);
    changed[10] = changed[10]! ^ 1;
    expect(verifies(w.signingSecret, p, changed)).toBe(false);
    const later = { ...p.headers, 'X-Crawlmouse-Timestamp': String(START / 1000 + 1) };
    expect(verifies(w.signingSecret, { ...p, headers: later })).toBe(false);
    expect(verifies(newSigningSecret(), p)).toBe(false);
    clock += 301_000;
    expect(verifies(w.signingSecret, p)).toBe(false);
  });

  it('G4: two destinations are each signed with their own secret', async () => {
    const a = await account();
    const wide = await webhook(a.accountId, null);
    const own = await webhook(a.accountId, a.siteId);
    const i = await incident(a.siteId);
    await deliverWebhook(depsOver(), opened(i, a.accountId, wide.to), MESSAGE);
    await deliverWebhook(depsOver(), opened(i, a.accountId, own.to), MESSAGE);
    expect(posts.map((p) => p.url)).toEqual([wide.url, own.url]);
    expect(posts.map((p) => verifies(wide.signingSecret, p))).toEqual([true, false]);
    expect(posts.map((p) => verifies(own.signingSecret, p))).toEqual([false, true]);
  });

  it('G5: after a rotation the next attempt uses the new secret, and the old one does not verify', async () => {
    const a = await account();
    const w = await webhook(a.accountId, null);
    answers = [DOWN];
    await deliverWebhook(depsOver(), opened(await incident(a.siteId), a.accountId, w.to), MESSAGE);
    const fresh = newSigningSecret();
    await mem.vault.rotate(a.accountId, w.row.id, fresh);
    clock += BACKOFF_MS[0]!;
    await retryWebhook(depsOver(), retries[0]!);
    expect(verifies(fresh, posts[1]!)).toBe(true);
    expect(verifies(w.signingSecret, posts[1]!)).toBe(false);
    // The same message under the same delivery id.
    expect(posts[1]!.body.equals(posts[0]!.body)).toBe(true);
    expect(posts[1]!.headers['X-Crawlmouse-Delivery']).toBe(
      posts[0]!.headers['X-Crawlmouse-Delivery'],
    );
  });
});

describe('attempts', () => {
  it('G6: the fifth failure ends the delivery, which the Sent log shows; no sixth, and the webhook stays on', async () => {
    const a = await account();
    const w = await webhook(a.accountId, null);
    answers = Array.from({ length: 9 }, () => DOWN);
    const planned = opened(await incident(a.siteId), a.accountId, w.to);
    await deliverWebhook(depsOver(), planned, MESSAGE);
    for (let n = 1; n < MAX_ATTEMPTS; n++) {
      expect(retries).toHaveLength(n);
      expect(Date.parse(retries[n - 1]!.at) - clock).toBe(BACKOFF_MS[n - 1]);
      // An event that comes early waits for its time and sends nothing.
      expect(await retryWebhook(depsOver(), retries[n - 1]!)).toMatchObject({ outcome: 'waiting' });
      retries.pop();
      clock = Date.parse(retries[n - 1]!.at);
      await retryWebhook(depsOver(), retries[n - 1]!);
    }
    expect(posts).toHaveLength(5);
    expect(retries).toHaveLength(4);
    clock += 24 * 3_600_000;
    expect(await retryWebhook(depsOver(), retries[3]!)).toEqual({ outcome: 'duplicate' });
    expect(await deliverWebhook(depsOver(), planned, MESSAGE)).toEqual({ outcome: 'duplicate' });
    expect(posts).toHaveLength(5);

    const log = await readDeliveries(depsOver().store.rowsOf(a.accountId), { siteId: a.siteId });
    expect(log).toHaveLength(1);
    expect(log[0]).toMatchObject({
      status: 'failed',
      attempts: 5,
      reason: 'http_error',
      error_code: 'http_500',
      http_status: 500,
      next_retry_at: null,
      destination_label: 'Ops channel',
    });
    // K3: the log names the destination by its label and holds no address.
    expect(JSON.stringify(log)).not.toContain('r.lab.crawlmouse.com');
    const [d] = await depsOver().store.destinations(a.accountId);
    expect(d).toMatchObject({ enabled: true, consecutive_failures: 5 });
  });

  it('a repeated event sends once, one after another or at the same time', async () => {
    const a = await account();
    const w = await webhook(a.accountId, null);
    const planned = opened(await incident(a.siteId), a.accountId, w.to);
    await Promise.all([1, 2, 3].map(() => deliverWebhook(depsOver(), planned, MESSAGE)));
    expect(await deliverWebhook(depsOver(), planned, MESSAGE)).toEqual({ outcome: 'duplicate' });
    expect(posts).toHaveLength(1);
    expect(await rowsOf(a.accountId)).toHaveLength(1);

    answers = [DOWN];
    await deliverWebhook(depsOver(), opened(await incident(a.siteId), a.accountId, w.to), MESSAGE);
    clock += BACKOFF_MS[0]!;
    await Promise.all([1, 2, 3].map(() => retryWebhook(depsOver(), retries.at(-1)!)));
    expect(posts).toHaveLength(3);
  });

  it('an attempt whose outcome was never stored is taken over after its claim runs out', async () => {
    const a = await account();
    const w = await webhook(a.accountId, null);
    const planned = opened(await incident(a.siteId), a.accountId, w.to);
    const dies = depsOver({
      post: async () => {
        throw new Error('the process ended');
      },
    });
    await expect(deliverWebhook(dies, planned, MESSAGE)).rejects.toThrow('the process ended');
    expect(await deliverWebhook(depsOver(), planned, MESSAGE)).toEqual({
      outcome: 'waiting',
      at: new Date(START + CLAIM_MS).toISOString(),
    });
    expect(posts).toEqual([]);
    clock += CLAIM_MS;
    expect(await retryWebhook(depsOver(), retries[0]!)).toEqual({ outcome: 'sent' });
    expect((await rowsOf(a.accountId))[0]).toMatchObject({ status: 'sent', attempts: 2 });
  });

  it('a fifth attempt whose outcome was never stored ends as failed, with no sixth', async () => {
    const a = await account();
    const w = await webhook(a.accountId, null);
    answers = [DOWN];
    await deliverWebhook(depsOver(), opened(await incident(a.siteId), a.accountId, w.to), MESSAGE);
    await run(
      `update public.incident_deliveries set status = 'pending', attempts = 5, reason = null,
         error_code = null, next_retry_at = null where account_id = $1`,
      [a.accountId],
    );
    clock += CLAIM_MS;
    expect(await retryWebhook(depsOver(), retries[0]!)).toEqual({
      outcome: 'not_sent',
      reason: 'interrupted',
    });
    expect(posts).toHaveLength(1);
    expect((await rowsOf(a.accountId))[0]).toMatchObject({ status: 'failed', attempts: 5 });
  });

  it('K4: a failure’s row and log lines hold codes, and no part of the URL, secret or Vault id', async () => {
    const a = await account();
    const w = await webhook(a.accountId, null);
    answers = [
      { ok: false, httpStatus: null, reason: 'tls_failed', errorCode: 'tls_failed' },
      { ok: false, httpStatus: null, reason: 'address_refused', errorCode: 'address_refused' },
    ];
    await deliverWebhook(depsOver(), opened(await incident(a.siteId), a.accountId, w.to), MESSAGE);
    clock += BACKOFF_MS[0]!;
    await retryWebhook(depsOver(), retries[0]!);
    const vaultIds = (
      await run(
        `select url_vault_secret_id u, signing_vault_secret_id s from public.webhook_destinations where id = $1`,
        [w.row.id],
      )
    )[0]!;
    const said = JSON.stringify([logs, retries, await rowsOf(a.accountId)]);
    expect(logs).toHaveLength(2);
    for (const secret of [new URL(w.url).pathname, w.signingSecret, vaultIds.u, vaultIds.s]) {
      expect(said).not.toContain(secret as string);
    }
  });

  it('K4: a database error is told by its code, since its text can hold a row’s values', async () => {
    const error = { code: '23514', message: 'Failing row contains (secret-value)' };
    const eq = async () => ({ data: null, error });
    const broken = supabaseWebhookStore({ from: () => ({ select: () => ({ eq }) }) } as never);
    await expect(broken.destinations(randomUUID())).rejects.toThrow(
      /^webhook: reading destinations failed: 23514$/,
    );
  });
});

describe('what is read again at every attempt', () => {
  const failing = async () => {
    const a = await account();
    const w = await webhook(a.accountId, null);
    answers = [DOWN];
    await deliverWebhook(depsOver(), opened(await incident(a.siteId), a.accountId, w.to), MESSAGE);
    clock += BACKOFF_MS[0]!;
    return { a, w };
  };

  it('G7: an account that dropped to Free after saving gets nothing, at first or on a retry', async () => {
    const { a, w } = await failing();
    await setTier(a.accountId, 'free');
    expect(await retryWebhook(depsOver(), retries[0]!)).toEqual({
      outcome: 'not_sent',
      reason: 'plan_free',
    });
    const next = opened(await incident(a.siteId), a.accountId, w.to);
    expect(await deliverWebhook(depsOver(), next, MESSAGE)).toEqual({
      outcome: 'not_sent',
      reason: 'plan_free',
    });
    expect(posts).toHaveLength(1);
    expect(await rowsOf(a.accountId)).toEqual([
      expect.objectContaining({ status: 'failed', reason: 'plan_free', next_retry_at: null }),
    ]);
  });

  it('sends in an active trial and not after it ends', async () => {
    const a = await account('free');
    const trial = (ends: number) =>
      run(
        `update public.accounts set state = 'pro_trial', tier = 'pro', trial_variant = 'no_card',
           trial_ends_at = $2, trial_used_at = now(),
           state_history = state_history || jsonb_build_object('state', 'pro_trial') where id = $1`,
        [a.accountId, new Date(ends).toISOString()],
      );
    // The paid-plan trigger on webhook_destinations reads the database clock, not the test clock,
    // so the trial ends a day after the real time while the webhook is saved.
    await trial(Date.now() + 86_400_000);
    const w = await webhook(a.accountId, null);
    await trial(START + 60_000);
    const send = async () =>
      deliverWebhook(depsOver(), opened(await incident(a.siteId), a.accountId, w.to), MESSAGE);
    expect(await send()).toEqual({ outcome: 'sent' });
    clock += 60_000;
    expect(await send()).toEqual({ outcome: 'not_sent', reason: 'plan_free' });
  });

  it.each([
    [
      'a removed site',
      'site_removed',
      `update public.sites set removed_at = now() where account_id = $1`,
    ],
    [
      'an account marked for deletion',
      'account_gone',
      `update public.accounts set deletion_confirmed_at = now(), purge_after = now() + interval '7 days' where id = $1`,
    ],
    [
      'a deleted webhook',
      'destination_gone',
      `delete from public.webhook_destinations where account_id = $1`,
    ],
    [
      'a webhook turned off',
      'destination_off',
      `update public.webhook_destinations set enabled = false where account_id = $1`,
    ],
  ])('%s gets nothing', async (_, reason, sql) => {
    const { a } = await failing();
    await run(sql, [a.accountId]);
    expect(await retryWebhook(depsOver(), retries[0]!)).toEqual({ outcome: 'not_sent', reason });
    expect(posts).toHaveLength(1);
  });

  it('a webhook deleted and made again does not get the old one’s message', async () => {
    const { a, w } = await failing();
    await depsOver().store.remove(a.accountId, w.row.id);
    await webhook(a.accountId, null);
    expect(await retryWebhook(depsOver(), retries[0]!)).toMatchObject({
      reason: 'destination_gone',
    });
    expect(posts).toHaveLength(1);
  });

  it('a site’s message goes to the webhook it was planned for, and never to the account’s instead', async () => {
    const a = await account();
    await webhook(a.accountId, null);
    const own = await webhook(a.accountId, a.siteId);
    const reads: string[][] = [];
    const vault = {
      ...mem.vault,
      read: async (...ids: [string, string]) => (reads.push(ids), mem.vault.read(...ids)),
    };
    const send = async () =>
      deliverWebhook(
        depsOver({ vault }),
        opened(await incident(a.siteId), a.accountId, own.to),
        MESSAGE,
      );
    expect(await send()).toEqual({ outcome: 'sent' });
    expect(reads).toEqual([[a.accountId, own.row.id]]);
    await run(`update public.webhook_destinations set enabled = false where id = $1`, [own.row.id]);
    expect(await send()).toEqual({ outcome: 'not_sent', reason: 'destination_off' });
    await depsOver().store.remove(a.accountId, own.row.id);
    expect(await send()).toEqual({ outcome: 'not_sent', reason: 'destination_gone' });
    expect(posts.map((p) => p.url)).toEqual([own.url]);
  });

  it('X9: with the switch off, or in preview for an unlisted user, nothing is sent or written', async () => {
    const { a, w } = await failing();
    const before = await rowsOf(a.accountId);
    const next = opened(await incident(a.siteId), a.accountId, w.to);
    const offs: Record<string, string>[] = [
      {},
      { V2_WEBHOOKS_AND_DEPLOY_HOOKS: 'on' },
      { V2_WEBHOOKS_AND_DEPLOY_HOOKS: 'preview' },
      { V2_WEBHOOKS_AND_DEPLOY_HOOKS: 'preview', V2_SPRINT_PREVIEW_USERS: randomUUID() },
    ];
    for (const off of offs) {
      env = off;
      expect(await deliverWebhook(depsOver(), next, MESSAGE)).toEqual({ outcome: 'off' });
      expect(await retryWebhook(depsOver(), retries[0]!)).toEqual({ outcome: 'off' });
      expect(await webhookTarget(depsOver(), a.accountId, a.siteId)).toBeNull();
    }
    expect(posts).toHaveLength(1);
    expect(await rowsOf(a.accountId)).toEqual(before);
    env = { V2_WEBHOOKS_AND_DEPLOY_HOOKS: 'preview', V2_SPRINT_PREVIEW_USERS: a.userId };
    expect(await deliverWebhook(depsOver(), next, MESSAGE)).toEqual({ outcome: 'sent' });
  });
});

describe('the delivery rules', () => {
  const on = { enabled: true, min_level: 'for_the_record', include_recovery: true } as const;

  it.each([
    ['opened', 'urgent', null],
    ['opened', 'worth_knowing', 'level_not_sent'],
    ['opened', 'for_the_record', 'level_not_sent'],
    ['digest', 'worth_knowing', null],
    ['digest', 'urgent', 'level_not_sent'],
    ['digest', 'for_the_record', 'level_not_sent'],
    ['recovered', 'urgent', null],
    ['test', 'for_the_record', null],
    ['escalated', 'urgent', 'not_planned'],
    ['reminder', 'urgent', 'not_planned'],
  ] as const)('%s at %s, to a webhook that takes every level: %s', (message_kind, level, want) => {
    expect(refusalOf(on, { message_kind, level })).toBe(want);
  });

  it('a webhook’s own settings narrow the rules', () => {
    const digest = { message_kind: 'digest', level: 'worth_knowing' } as const;
    expect(refusalOf({ ...on, min_level: 'urgent' }, digest)).toBe('below_min_level');
    expect(refusalOf({ ...on, min_level: 'worth_knowing' }, digest)).toBeNull();
    const recovered = { message_kind: 'recovered', level: 'urgent' } as const;
    expect(refusalOf({ ...on, include_recovery: false }, recovered)).toBe('recovery_off');
    expect(refusalOf({ ...on, enabled: false }, { message_kind: 'test', level: 'urgent' })).toBe(
      'destination_off',
    );
  });

  it('a recovery goes only to a webhook that was sent the incident', async () => {
    const a = await account();
    const told = await webhook(a.accountId, null);
    const added = await webhook(a.accountId, a.siteId);
    const i = await incident(a.siteId);
    await deliverWebhook(depsOver(), opened(i, a.accountId, told.to), MESSAGE);
    const closed: Incident = { ...i, closed_at: nowIso(), close_reason: 'recovered' };
    const sent = await readDeliveries(depsOver().store.rowsOf(a.accountId), { siteId: a.siteId });
    const plans = planRecovered(closed, a.accountId, sent, nowIso());
    expect(plans.map((p) => p.destination_hash)).toEqual([told.to.destination_hash]);
    expect(await deliverWebhook(depsOver(), plans[0]!, MESSAGE)).toEqual({ outcome: 'sent' });
    // A plan that names one that was not told is refused by the sender itself.
    const key = `recovered:${i.id}:other`;
    const wrong = { ...plans[0]!, ...added.to, idempotency_key: key };
    expect(await deliverWebhook(depsOver(), wrong, MESSAGE)).toEqual({
      outcome: 'not_sent',
      reason: 'not_told',
    });
    expect(posts).toHaveLength(2);
  });

  it('a digest waits for Friday 09:00 on the account’s clock, then lists its incidents', async () => {
    const a = await account();
    const w = await webhook(a.accountId, null);
    const about = { siteId: a.siteId, accountId: a.accountId };
    const zone = 'Europe/Vilnius';
    const [planned] = planDigest(['worth_knowing'], about, [w.to], nowIso(), zone);
    const one = { incident_id: randomUUID(), level: 'worth_knowing' as const, parts: PARTS };
    const message: WebhookMessage = {
      kind: 'digest',
      incidents: Array.from({ length: DIGEST_MAX + 2 }, () => one),
    };
    const due = nextDigestAt(nowIso(), zone);
    expect(await deliverWebhook(depsOver(), planned!, message)).toEqual({
      outcome: 'not_due',
      at: due,
    });
    expect(await rowsOf(a.accountId)).toEqual([]);
    clock = Date.parse(due);
    expect(new Date(clock).toISOString()).toBe('2026-12-04T07:00:00.000Z');
    expect(await deliverWebhook(depsOver(), planned!, message)).toEqual({ outcome: 'sent' });
    const body = JSON.parse(posts[0]!.body.toString());
    expect(body.incidents).toHaveLength(DIGEST_MAX);
    expect(body).toMatchObject({ message_kind: 'digest', incident_id: null, more: 2 });
  });

  it('a site’s own webhook comes before the account’s, when it is on', async () => {
    const a = await account();
    const wide = await webhook(a.accountId, null);
    const own = await webhook(a.accountId, a.siteId);
    const other = await a.site();
    const target = async (siteId: string) =>
      (await webhookTarget(depsOver(), a.accountId, siteId))?.destination_hash;
    expect(await target(a.siteId)).toBe(own.to.destination_hash);
    expect(await target(other)).toBe(wide.to.destination_hash);
    await run(`update public.webhook_destinations set enabled = false where id = $1`, [own.row.id]);
    expect(await target(a.siteId)).toBe(wide.to.destination_hash);
    await run(`update public.webhook_destinations set enabled = false where id = $1`, [
      wide.row.id,
    ]);
    expect(await target(a.siteId)).toBeUndefined();
  });

  it('G8: a test is stored as a test, with no incident', async () => {
    const a = await account();
    const w = await webhook(a.accountId, null);
    const planned = planTest({ siteId: a.siteId, accountId: a.accountId }, w.to, nowIso());
    expect(await deliverWebhook(depsOver(), planned, { kind: 'test' })).toEqual({
      outcome: 'sent',
    });
    expect(await rowsOf(a.accountId)).toEqual([
      expect.objectContaining({ message_kind: 'test', incident_id: null, status: 'sent' }),
    ]);
    const body = JSON.parse(posts[0]!.body.toString());
    for (const part of FIVE_PARTS) expect(body[part]).toBeTruthy();
  });
});

describe('two accounts', () => {
  it('neither account’s webhook, delivery or site is reached through the other', async () => {
    const a = await account();
    const b = await account();
    const wa = await webhook(a.accountId, null);
    const wb = await webhook(b.accountId, null);
    const cross = opened(await incident(a.siteId), a.accountId, wb.to);
    expect(await deliverWebhook(depsOver(), cross, MESSAGE)).toMatchObject({
      reason: 'destination_gone',
    });
    const site = opened(await incident(b.siteId), a.accountId, wa.to);
    expect(await deliverWebhook(depsOver(), site, MESSAGE)).toMatchObject({
      reason: 'site_removed',
    });
    expect(posts).toEqual([]);

    answers = [DOWN];
    await deliverWebhook(depsOver(), opened(await incident(b.siteId), b.accountId, wb.to), MESSAGE);
    const { deliveryId } = retries[0]!;
    expect(await retryWebhook(depsOver(), { accountId: a.accountId, deliveryId })).toMatchObject({
      reason: 'delivery_gone',
    });
    expect(await depsOver().store.rowsOf(a.accountId).rows({ siteId: b.siteId })).toEqual([]);
    expect(await depsOver().store.remove(a.accountId, wb.row.id)).toBe(false);
  });
});

describe('X1: text a site controls', () => {
  const HOSTILE =
    '<script>alert(1)</script> <img src=x onerror=alert(1)> [x](javascript:alert(1)) <!channel> ' +
    '<https://evil.example|click>\r\nX-Injected: 1';

  it('is one JSON string with Slack’s marks made plain, and adds no header', async () => {
    const a = await account();
    const w = await webhook(a.accountId, null);
    const parts = buildFiveParts({ ...PARTS, what_changed: HOSTILE, where: HOSTILE });
    const planned = opened(await incident(a.siteId), a.accountId, w.to);
    await deliverWebhook(depsOver(), planned, { kind: 'incident', parts });
    const text = posts[0]!.body.toString();
    const body = JSON.parse(text);
    expect(text).not.toMatch(/[<>\r\n]/);
    expect(body.what_changed).toContain('&lt;!channel&gt;');
    expect(body.where).toContain('&lt;https://evil.example|click&gt;');
    expect(Object.keys(posts[0]!.headers).sort()).toEqual([
      'X-Crawlmouse-Delivery',
      'X-Crawlmouse-Signature',
      'X-Crawlmouse-Timestamp',
    ]);
    for (const value of Object.values(posts[0]!.headers)) expect(value).toMatch(/^[\w=-]+$/);
  });

  it('a message of another kind than its delivery is refused', () => {
    const row = {
      id: randomUUID(),
      message_kind: 'digest',
      level: 'worth_knowing',
      site_id: randomUUID(),
      incident_id: null,
      created_at: new Date(START).toISOString(),
    } as const;
    expect(() => webhookBody(row, MESSAGE)).toThrow(RangeError);
  });
});
