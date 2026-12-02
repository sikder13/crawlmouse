import { randomUUID } from 'node:crypto';
import type { PGlite } from '@electric-sql/pglite';
import type { SupabaseClient } from '@supabase/supabase-js';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { applyAllMigrations, freshDb } from '../../../__tests__/helpers/pglite-migrations';
import { postgrestOver } from '../../../__tests__/helpers/postgrest-pglite';
import {
  ROWS,
  insertRow,
  personalAccount,
  prepareMeasurement,
  signUp,
} from '../../../__tests__/helpers/v2-check-tables';
import { slackDestinationHash } from '../monitor/alerts';
import { slackFailure } from './slack-failure';

/**
 * The last alert to the account's current Slack webhook, if it failed (note 027): read over the
 * service-role client through the PostgREST stand-in, against the migrated schema. The webhook is
 * told apart by `alert_events.destination_hash`, the pepper's hash of its URL, so a replaced webhook
 * leaves the old one's failure behind.
 */

let db: PGlite;
beforeAll(async () => {
  db = await freshDb();
  await applyAllMigrations(db);
  await prepareMeasurement(db);
}, 300_000);
afterAll(async () => db.close());

const PEPPER = 'p'.repeat(40);
const client = () => postgrestOver(db, { maxRows: 1000 });
const read = (accountId: string, pepper: string | null = PEPPER) =>
  slackFailure(client(), accountId, pepper, new Date());
const hook = (tag: string) => `https://hooks.slack.com/services/T0000/B0000/${tag}`;

async function paidAccount() {
  const userId = await signUp(db, `sf-${randomUUID()}@example.com`);
  const { accountId } = await personalAccount(db, userId);
  await db.query(
    `update public.accounts
        set state = 'pro_trial', tier = 'pro', trial_variant = 'no_card',
            trial_ends_at = now() + interval '7 days', trial_used_at = now(),
            state_history = state_history || jsonb_build_array(
              jsonb_build_object('state', 'pro_trial', 'since', now()))
      where id = $1`,
    [accountId],
  );
  const siteId = randomUUID();
  await insertRow(db, 'sites', ROWS.sites(siteId, accountId, `${siteId.slice(0, 8)}.example`));
  const ruleId = randomUUID();
  await insertRow(db, 'alert_rules', ROWS.alert_rules(ruleId, accountId, null));
  return { accountId, siteId, ruleId };
}

const connect = (accountId: string, url: string) =>
  db.query(`select public.set_account_slack_webhook($1, $2)`, [accountId, url]);

/** One Slack alert of a new check of the site, to `url`, as record_alert_delivery leaves it. */
async function slackEvent(
  a: { siteId: string; ruleId: string },
  url: string,
  status: 'sent' | 'failed' | 'suppressed',
  reason: string | null,
  at: string,
) {
  const checkId = randomUUID();
  await insertRow(db, 'checks', ROWS.checks(checkId, a.siteId));
  await insertRow(db, 'alert_events', {
    ...ROWS.alert_events(randomUUID(), a.ruleId, a.siteId, checkId),
    channel: 'slack',
    destination_hash: slackDestinationHash(PEPPER, url),
    status,
    reason,
    sent_at: at,
  });
}

describe('slackFailure', () => {
  it('answers the code and time of a failed last alert to the current webhook', async () => {
    const a = await paidAccount();
    await connect(a.accountId, hook('one'));
    await slackEvent(a, hook('one'), 'sent', null, '2026-12-01T10:00:00Z');
    await slackEvent(a, hook('one'), 'failed', 'slack_404', '2026-12-02T14:26:24Z');
    expect(await read(a.accountId)).toEqual({
      code: 'slack_404',
      at: expect.stringMatching(/^2026-12-02T14:26:24/),
    });
  });

  it('answers null once a later alert to it was sent', async () => {
    const a = await paidAccount();
    await connect(a.accountId, hook('two'));
    await slackEvent(a, hook('two'), 'failed', 'slack_503', '2026-12-01T10:00:00Z');
    await slackEvent(a, hook('two'), 'sent', null, '2026-12-02T10:00:00Z');
    expect(await read(a.accountId)).toBeNull();
  });

  it('a suppressed row (no destination at the time) is not a post and is passed over', async () => {
    const a = await paidAccount();
    await connect(a.accountId, hook('three'));
    await slackEvent(a, hook('three'), 'failed', 'slack_410', '2026-12-01T10:00:00Z');
    await slackEvent(a, hook('three'), 'suppressed', 'slack_unavailable', '2026-12-02T10:00:00Z');
    expect((await read(a.accountId))?.code).toBe('slack_410');
  });

  it('a replaced webhook leaves the old one’s failure behind', async () => {
    const a = await paidAccount();
    await connect(a.accountId, hook('old'));
    await slackEvent(a, hook('old'), 'failed', 'slack_404', '2026-12-01T10:00:00Z');
    expect((await read(a.accountId))?.code).toBe('slack_404');
    await connect(a.accountId, hook('new'));
    expect(await read(a.accountId)).toBeNull();
  });

  it('reads nothing of another account’s webhook', async () => {
    const a = await paidAccount();
    const b = await paidAccount();
    await connect(a.accountId, hook('mine'));
    await connect(b.accountId, hook('theirs'));
    await slackEvent(b, hook('theirs'), 'failed', 'slack_404', '2026-12-01T10:00:00Z');
    expect(await read(a.accountId)).toBeNull();
    expect((await read(b.accountId))?.code).toBe('slack_404');
  });

  it('answers null with no webhook, with no pepper, and once the account is marked for deletion', async () => {
    const a = await paidAccount();
    expect(await read(a.accountId)).toBeNull();
    await connect(a.accountId, hook('four'));
    await slackEvent(a, hook('four'), 'failed', 'slack_404', '2026-12-01T10:00:00Z');
    expect(await read(a.accountId, null)).toBeNull();
    // account_slack_webhook_url answers no URL for a marked account, as for a tier without Slack.
    await db.query(
      `update public.accounts set deletion_confirmed_at = now(), purge_after = now() + interval '7 days' where id = $1`,
      [a.accountId],
    );
    expect(await read(a.accountId)).toBeNull();
  });
});

describe('slackFailure, when a read fails (Q1, note 028)', () => {
  const PATH = 'T0ERRPATH/B0ERRPATH/errCanary5432';
  const URL = `https://hooks.slack.com/services/${PATH}`;
  /** An error that carries the URL in every field, the worst a database or proxy could answer. */
  const loud = { code: '57014', message: `failed for ${URL}`, details: URL, hint: URL };

  /** A client whose rpc() answers `rpc`, and whose alert_events read answers `read`. */
  function client(
    rpc: { data: unknown; error: unknown },
    read: { data: unknown; error: unknown },
  ): { sb: SupabaseClient; reads: number[] } {
    const reads: number[] = [];
    const builder: Record<string, unknown> = {};
    for (const m of ['select', 'eq', 'in', 'order', 'limit']) builder[m] = () => builder;
    builder.then = (ok: (v: unknown) => unknown) => {
      reads.push(1);
      return Promise.resolve(read).then(ok);
    };
    const sb = { rpc: async () => rpc, from: () => builder } as unknown as SupabaseClient;
    return { sb, reads };
  }

  const logged: unknown[] = [];
  afterEach(() => {
    vi.restoreAllMocks();
    logged.length = 0;
  });
  const spyConsole = () => {
    for (const m of ['log', 'info', 'warn', 'error', 'debug'] as const) {
      vi.spyOn(console, m).mockImplementation((...a: unknown[]) => void logged.push(a));
    }
  };

  async function thrown(sb: SupabaseClient): Promise<string> {
    const e = await slackFailure(sb, randomUUID(), PEPPER, new Date()).then(
      () => null,
      (err: unknown) => err as Error,
    );
    expect(e).toBeInstanceOf(Error);
    return JSON.stringify([e!.message, e!.stack, String(e), logged]);
  }

  it('the URL read failing: thrown with its code alone, nothing logged carries the URL', async () => {
    spyConsole();
    const out = await thrown(client({ data: null, error: loud }, { data: [], error: null }).sb);
    expect(out).toContain('account_slack_webhook_url: 57014');
    expect(out).not.toContain(PATH);
    expect(out).not.toContain('errCanary5432');
  });

  it('the alert_events read failing after the URL was read: thrown with its code alone, no URL', async () => {
    spyConsole();
    const c = client({ data: URL, error: null }, { data: null, error: loud });
    const out = await thrown(c.sb);
    // Not vacuous: the URL was read, and the read that failed is the one after it.
    expect(c.reads).toEqual([1]);
    expect(out).toContain('alert_events: 57014');
    expect(out).not.toContain(PATH);
    expect(out).not.toContain('errCanary5432');
  });
});
