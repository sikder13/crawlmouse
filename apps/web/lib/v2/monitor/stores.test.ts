import { randomUUID } from 'node:crypto';
import type { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { applyAllMigrations, freshDb } from '../../../__tests__/helpers/pglite-migrations';
import { postgrestOver } from '../../../__tests__/helpers/postgrest-pglite';
import {
  ROWS,
  insertRow,
  personalAccount,
  prepareMeasurement,
  signUp,
} from '../../../__tests__/helpers/v2-check-tables';
import { memoryLedger, memoryTransport } from '../mail/memory';
import { deliverAlert, type AlertDeps } from './alerts';
import { supabaseAlertStore, supabaseEarlierAlerts } from './alerts-store';
import { sendSummary, type SummaryDeps } from './summary';
import { supabaseSummaryStore } from './summary-store';

/**
 * The alert and summary ports over the service-role client (alerts-store.ts, summary-store.ts), run
 * through PostgREST's calls against the migrated schema (review r1, test quality B2): the stand-in
 * answers each query builder call the way supabase-js does, and caps every read at 1,000 rows, as
 * `max_rows` in infra/supabase/config.toml caps production's.
 */

const MAX_ROWS = 1000;
let db: PGlite;

beforeAll(async () => {
  db = await freshDb();
  await applyAllMigrations(db);
  await prepareMeasurement(db);
}, 300_000);
afterAll(async () => db.close());

const client = () => postgrestOver(db, { maxRows: MAX_ROWS });

async function paidAccount(timezone = 'UTC') {
  const email = `st-${randomUUID()}@example.com`;
  const userId = await signUp(db, email);
  const { accountId, seatId } = await personalAccount(db, userId);
  await db.query(
    `update public.accounts
        set timezone = $2, state = 'pro_trial', tier = 'pro', trial_variant = 'no_card',
            trial_ends_at = now() + interval '7 days', trial_used_at = now(),
            state_history = state_history || jsonb_build_array(
              jsonb_build_object('state', 'pro_trial', 'since', now()))
      where id = $1`,
    [accountId, timezone],
  );
  return { userId, accountId, seatId, email };
}

async function site(accountId: string | null) {
  const siteId = randomUUID();
  await insertRow(db, 'sites', ROWS.sites(siteId, accountId, `${siteId.slice(0, 8)}.example`));
  return siteId;
}

async function check(siteId: string, previous: string | null = null) {
  const id = randomUUID();
  await insertRow(db, 'checks', { ...ROWS.checks(id, siteId), previous_check_id: previous });
  return id;
}

const mark = (accountId: string, column: 'deletion_confirmed_at' | 'deleted_at') =>
  db.query(
    column === 'deleted_at'
      ? `update public.accounts set deleted_at = now() where id = $1`
      : `update public.accounts set deletion_confirmed_at = now(), purge_after = now() + interval '7 days' where id = $1`,
    [accountId],
  );

describe('supabaseAlertStore.context', () => {
  it('reads a kept site’s later check: its account, zone, host, channel, and not first', async () => {
    const a = await paidAccount('Europe/Berlin');
    const s = await site(a.accountId);
    await db.query(`update public.sites set slack_channel = '#seo' where id = $1`, [s]);
    const first = await check(s);
    const second = await check(s, first);
    expect(await supabaseAlertStore(client()).context(second)).toEqual({
      checkId: second,
      siteId: s,
      accountId: a.accountId,
      siteRemoved: false,
      accountMarked: false,
      previousCheckId: first,
      firstCheck: false,
      finished: true,
      host: `${s.slice(0, 8)}.example`,
      slackChannel: '#seo',
      finishedAt: ROWS.checks(second, s).finished_at,
      zone: 'Europe/Berlin',
    });
  });

  it('reads a partial check as ended: its rows alert, and it writes only rows that were compared (owner rule R3)', async () => {
    const a = await paidAccount();
    const s = await site(a.accountId);
    const first = await check(s);
    const second = await check(s, first);
    await db.query(`update public.checks set status = 'partial' where id = $1`, [second]);
    expect(await supabaseAlertStore(client()).context(second)).toMatchObject({ finished: true });
  });

  it('reads a site’s first check as first', async () => {
    const a = await paidAccount();
    const c = await check(await site(a.accountId));
    expect(await supabaseAlertStore(client()).context(c)).toMatchObject({
      firstCheck: true,
      previousCheckId: null,
    });
  });

  it('reads an account marked for deletion, or deleted, as marked', async () => {
    for (const column of ['deletion_confirmed_at', 'deleted_at'] as const) {
      const a = await paidAccount();
      const s = await site(a.accountId);
      const c = await check(s, await check(s));
      const store = supabaseAlertStore(client());
      expect((await store.context(c))?.accountMarked).toBe(false);
      await mark(a.accountId, column);
      expect((await store.context(c))?.accountMarked).toBe(true);
    }
  });

  it('reads a removed site, an audit nobody kept, and no such check', async () => {
    const a = await paidAccount();
    const s = await site(a.accountId);
    const later = await check(s, await check(s));
    const store = supabaseAlertStore(client());
    expect((await store.context(later))?.siteRemoved).toBe(false);
    await db.query(`update public.sites set removed_at = now() where id = $1`, [s]);
    expect((await store.context(later))?.siteRemoved).toBe(true);
    const unkept = await check(await site(null));
    expect(await store.context(unkept)).toMatchObject({ accountId: null, accountMarked: false });
    expect(await store.context(randomUUID())).toBeNull();
  });
});

describe('a recovery notice over the migrated schema (issue #537)', () => {
  const PEPPER = 'p'.repeat(40);

  it('is sent and recorded for a block that was alerted, and not for one that was not', async () => {
    const a = await paidAccount();
    const transport = memoryTransport();
    const deps = (): AlertDeps => ({
      store: supabaseAlertStore(client()),
      earlier: supabaseEarlierAlerts(client()),
      mail: {
        ledger: memoryLedger(new Set()),
        transport,
        pepper: PEPPER,
        now: () => new Date(),
        log: () => {},
      },
      linkSecret: 's'.repeat(40),
      unsubscribeLinks: () => ({
        page: 'https://crawlmouse.com/unsubscribe?t=x',
        oneClick: 'https://crawlmouse.com/api/unsubscribe?t=x',
      }),
      postSlack: async () => ({ ok: true }),
      capture: async () => {},
      log: () => {},
      now: () => new Date(),
    });
    const at = (n: number) => `2026-11-0${n}T10:00:00.000Z`;
    const verdict = (v: string) => [{ ua: 'GPTBot', verdict: v }];
    /** Check `n` of site `s`, finished on day `n`, with GPTBot's verdict and one row for it. */
    const step = async (
      s: string,
      n: number,
      previous: string,
      v: string,
      kind: 'opened' | 'resolved',
    ) => {
      const c = await check(s, previous);
      await db.query(
        `update public.checks set finished_at = $2, crawlers = $3::jsonb where id = $1`,
        [c, at(n), JSON.stringify(verdict(v))],
      );
      const changeId = randomUUID();
      await insertRow(db, 'changes', {
        ...ROWS.changes(changeId, s, c),
        detected_at: at(n),
        kind,
        severity: kind === 'resolved' ? 'info' : 'bad',
      });
      return { c, changeId };
    };
    for (const alerted of [true, false]) {
      const s = await site(a.accountId);
      const blocked = await step(s, 2, await check(s), 'disallowed_by_robots', 'opened');
      if (alerted) {
        expect(await deliverAlert(deps(), blocked.c, 'email')).toMatchObject({ status: 'sent' });
      }
      transport.sent.length = 0;
      const back = await step(s, 3, blocked.c, 'allowed', 'resolved');
      expect(await deliverAlert(deps(), back.c, 'email')).toEqual(
        alerted ? { status: 'sent', reason: null } : { status: 'none' },
      );
      expect(transport.sent.map((m) => [m.to, m.subject])).toEqual(
        alerted ? [[a.email, `${s.slice(0, 8)}.example: 1 problem resolved`]] : [],
      );
      const { rows } = await db.query<{ status: string; change_ids: string[] }>(
        `select status, change_ids from public.alert_events where check_id = $1`,
        [back.c],
      );
      expect(rows).toEqual(alerted ? [{ status: 'sent', change_ids: [back.changeId] }] : []);
    }
  });
});

describe('supabaseAlertStore.slackUrl', () => {
  it('answers the URL for a paid account, and null once the account is marked', async () => {
    const a = await paidAccount();
    const url = 'https://hooks.slack.com/services/T0000/B0000/storeAdapter1';
    await db.query(`select public.set_account_slack_webhook($1, $2)`, [a.accountId, url]);
    const store = supabaseAlertStore(client());
    expect(await store.slackUrl(a.accountId, new Date())).toBe(url);
    await mark(a.accountId, 'deletion_confirmed_at');
    expect(await store.slackUrl(a.accountId, new Date())).toBeNull();
  });
});

describe('supabaseAlertStore.emailProviderId (Q1, journey step 8)', () => {
  it('answers the provider’s id of a sent key, and null for a key that failed or was never claimed', async () => {
    const a = await paidAccount();
    const sent = `alert:${randomUUID()}:email:${a.seatId}`;
    const failed = `alert:${randomUUID()}:email:${a.seatId}`;
    for (const [key, status, id] of [
      [sent, 'sent', 're_provider_1'],
      [failed, 'failed', null],
    ] as const) {
      await db.query(
        `insert into public.email_sends (idempotency_key, kind, address_hash, account_id, status,
                                         attempts, provider_message_id, claimed_at, updated_at, sent_at)
         values ($1, 'alert', repeat('a', 64), $2, $3, 1, $4, now(), now(),
                 case when $3 = 'sent' then now() end)`,
        [key, a.accountId, status, id],
      );
    }
    const store = supabaseAlertStore(client());
    expect(await store.emailProviderId(sent)).toBe('re_provider_1');
    expect(await store.emailProviderId(failed)).toBeNull();
    expect(await store.emailProviderId(`alert:${randomUUID()}:email:none`)).toBeNull();
  });
});

describe('supabaseSummaryStore.account', () => {
  it('reads the zone, and an account marked for deletion, or deleted, as marked', async () => {
    const store = supabaseSummaryStore(client(), () => {});
    for (const column of ['deletion_confirmed_at', 'deleted_at'] as const) {
      const a = await paidAccount('America/New_York');
      expect(await store.account(a.accountId)).toEqual({
        marked: false,
        zone: 'America/New_York',
      });
      await mark(a.accountId, column);
      expect((await store.account(a.accountId))?.marked).toBe(true);
    }
    expect(await store.account(randomUUID())).toBeNull();
  });

  it('reads a zone the runtime does not know as UTC', async () => {
    const a = await paidAccount();
    await db.query(`update public.accounts set timezone = 'Mars/Olympus' where id = $1`, [
      a.accountId,
    ]);
    expect((await supabaseSummaryStore(client(), () => {}).account(a.accountId))?.zone).toBe('UTC');
  });
});

describe('supabaseSummaryStore.sites: a baseline is not a change (S2, D6)', () => {
  it('answers a week holding only a baseline as no change, and sendSummary sends nothing', async () => {
    const store = supabaseSummaryStore(client(), () => {});
    const a = await paidAccount();
    const s = await site(a.accountId);
    const c = await check(s);
    await insertRow(db, 'changes', {
      ...ROWS.changes(randomUUID(), s, c),
      kind: 'baseline',
      severity: null,
      subject: 'content',
      summary: 'First check: the baseline',
      where: 'all pages',
      ua: null,
      detected_at: '2026-11-10T00:00:00.000Z',
    });
    const week = ['2026-11-09T00:00:00.000Z', '2026-11-16T00:00:00.000Z'] as const;
    const { rows: next } = await db.query<{ next_check_at: Date | null }>(
      `select next_check_at from public.sites where id = $1`,
      [s],
    );
    const nextCheckAt =
      next[0]!.next_check_at === null ? null : next[0]!.next_check_at.toISOString();
    // Its check finished on 20 Oct (the fixture's), outside this week: none checked.
    expect(await store.sites(a.accountId, ...week)).toEqual([
      { siteId: s, host: `${s.slice(0, 8)}.example`, changes: [], checked: 0, nextCheckAt },
    ]);
    const unused = () => {
      throw new Error('reached past the empty-week rule');
    };
    const answer = await sendSummary(
      {
        store,
        mail: {
          ledger: unused,
          transport: unused,
          pepper: 'p',
          now: () => new Date(),
          log: () => {},
        },
        linkSecret: 's'.repeat(40),
        unsubscribeLinks: unused,
        capture: unused,
        log: () => {},
        now: () => new Date(),
      } as unknown as SummaryDeps,
      { accountId: a.accountId, weekKey: '2026-W46', weekStart: week[1] },
    );
    expect(answer).toEqual({ skip: 'empty' });
    // The control: an opened row the same week is a change, and is read.
    await insertRow(db, 'changes', {
      ...ROWS.changes(randomUUID(), s, c),
      detected_at: '2026-11-11T00:00:00.000Z',
    });
    const read = await store.sites(a.accountId, ...week);
    expect(read[0]!.changes.map((x) => x.kind)).toEqual(['opened']);
  });

  it('counts the checks that ended in the week, finished or partial, inside its bounds only', async () => {
    const store = supabaseSummaryStore(client(), () => {});
    const a = await paidAccount();
    const s = await site(a.accountId);
    const week = ['2026-11-09T00:00:00.000Z', '2026-11-16T00:00:00.000Z'] as const;
    for (const [status, at] of [
      ['finished', '2026-11-10T06:20:00.000Z'],
      ['partial', '2026-11-15T23:59:59.000Z'],
      ['finished', '2026-11-16T00:00:00.000Z'], // the next week's first instant
      ['finished', '2026-11-08T23:59:59.000Z'], // the week before
    ] as const) {
      const id = await check(s);
      await db.query(`update public.checks set status = $2, finished_at = $3 where id = $1`, [
        id,
        status,
        at,
      ]);
    }
    expect((await store.sites(a.accountId, ...week))[0]!.checked).toBe(2);
  });

  // Q1's gate on #289: with the status filter removed, nothing failed. A week whose only check
  // failed is not "checked, nothing changed": it counts no check, so with no change it sends nothing.
  it('does not count a failed check, so a week whose only check failed sends nothing', async () => {
    const store = supabaseSummaryStore(client(), () => {});
    const a = await paidAccount();
    const s = await site(a.accountId);
    const week = ['2026-11-09T00:00:00.000Z', '2026-11-16T00:00:00.000Z'] as const;
    // A failed check as the schema holds one: no lineage, coverage or grades, and a reason.
    await insertRow(db, 'checks', {
      ...ROWS.checks(randomUUID(), s),
      status: 'failed',
      lineage_id: null,
      coverage: null,
      technical_seo: null,
      ai_readability: null,
      failure_reason: 'timeout',
      finished_at: '2026-11-12T06:20:00.000Z',
    });
    expect((await store.sites(a.accountId, ...week))[0]!.checked).toBe(0);
    const unused = () => {
      throw new Error('reached past the empty-week rule');
    };
    const answer = await sendSummary(
      {
        store,
        mail: {
          ledger: unused,
          transport: unused,
          pepper: 'p',
          now: () => new Date(),
          log: () => {},
        },
        linkSecret: 's'.repeat(40),
        unsubscribeLinks: unused,
        capture: unused,
        log: () => {},
        now: () => new Date(),
      } as unknown as SummaryDeps,
      { accountId: a.accountId, weekKey: '2026-W46', weekStart: week[1] },
    );
    expect(answer).toEqual({ skip: 'empty' });
  });
});

describe('a move of a Technical SEO grade refused with the crawl (S-631)', () => {
  const delta = (grade: 'technical_seo' | 'ai_readability') => ({
    grade,
    from_score: 84,
    to_score: 70.8,
    from_grade: 'B+',
    to_grade: 'B-',
  });

  /**
   * A site with three checks. The last one's grade row was compared with the first, not with the
   * check before it, as a row is when that check's crawl did not finish (owner rule R3).
   */
  async function gradeRow(refused: 'first' | 'last' | null) {
    const a = await paidAccount();
    const s = await site(a.accountId);
    const first = await check(s);
    const last = await check(s, await check(s, first));
    if (refused) {
      await db.query(`update public.checks set technical_seo = technical_seo || $2 where id = $1`, [
        refused === 'first' ? first : last,
        JSON.stringify({
          score: null,
          grade: null,
          site_structure_score: null,
          refusal: { refused: true, triggers: ['crawl_refused'] },
        }),
      ]);
    }
    const row = {
      ...ROWS.changes(randomUUID(), s, last),
      previous_check_id: first,
      kind: 'changed',
      severity: null,
      subject: 'grade',
      where: 'all pages',
      ua: null,
      detected_at: '2026-11-10T00:00:00.000Z',
    };
    await insertRow(db, 'changes', {
      ...row,
      summary: 'Technical SEO B+ → B- (84 → 70.8); AI readability B+ → B- (84 → 70.8)',
      grade_deltas: [delta('technical_seo'), delta('ai_readability')],
    });
    const alerts = supabaseAlertStore(client());
    const data = await alerts.data({
      ...(await alerts.context(last))!,
      accountId: a.accountId,
    });
    const [week] = await supabaseSummaryStore(client(), () => {}).sites(
      a.accountId,
      '2026-11-09T00:00:00.000Z',
      '2026-11-16T00:00:00.000Z',
    );
    const read = (c: { summary: string; grade_deltas: readonly { grade: string }[] }) => [
      c.summary,
      c.grade_deltas.map((g) => g.grade),
    ];
    return { alert: data.changes.map(read), summary: week!.changes.map(read) };
  }

  it('is in neither an alert nor the weekly summary, whichever check was refused', async () => {
    const left = [['AI readability B+ → B- (84 → 70.8)', ['ai_readability']]];
    for (const which of ['first', 'last'] as const) {
      expect(await gradeRow(which)).toEqual({ alert: left, summary: left });
    }
  });

  it('is in both when neither check was refused', async () => {
    const both = [
      [
        'Technical SEO B+ → B- (84 → 70.8); AI readability B+ → B- (84 → 70.8)',
        ['technical_seo', 'ai_readability'],
      ],
    ];
    expect(await gradeRow(null)).toEqual({ alert: both, summary: both });
  });
});

describe('the recipients through PostgREST’s set-returning calls (review r1, security S1)', () => {
  it('alert recipients: the seats whose scope covers the site', async () => {
    const a = await paidAccount();
    const one = await site(a.accountId);
    const two = await site(a.accountId);
    const email = `scoped-${randomUUID()}@example.com`;
    const userId = await signUp(db, email);
    const { rows } = await db.query<{ id: string }>(
      `insert into public.seats (account_id, user_id, invited_email, role, status, accepted_at,
                                 client_scope_all)
       values ($1, $2, $3, 'account_manager', 'active', now(), false) returning id`,
      [a.accountId, userId, email],
    );
    const scoped = rows[0]!.id;
    await insertRow(db, 'seat_sites', ROWS.seat_sites(scoped, two, a.accountId));
    const store = supabaseAlertStore(client());
    expect(await store.emailRecipients(a.accountId, one)).toEqual([
      { seatId: a.seatId, email: a.email },
    ]);
    expect(await store.emailRecipients(a.accountId, two)).toEqual([
      { seatId: a.seatId, email: a.email },
      { seatId: scoped, email },
    ]);
    expect(await supabaseSummaryStore(client(), () => {}).recipients(a.accountId)).toEqual([
      { seatId: a.seatId, email: a.email, sites: null },
      { seatId: scoped, email, sites: [two] },
    ]);
  });
});

/** `n` more copies of change `id`, each a second later, at a `where` of its own (the idempotency key). */
const copies = (id: string, n: number) =>
  db.query(
    `insert into public.changes
     select (jsonb_populate_record(c, jsonb_build_object(
               'id', gen_random_uuid(), 'detected_at', c.detected_at + make_interval(secs => g),
               'where', c."where" || ' #' || gen_random_uuid()))).*
       from public.changes c, generate_series(1, $2) g
      where c.id = $1`,
    [id, n],
  );

describe('reads past PostgREST’s 1,000 rows (review r1, correctness S3)', () => {
  it('alert data: every change of the check, and every event of the fixes they name', async () => {
    const a = await paidAccount();
    const s = await site(a.accountId);
    const c = await check(s, await check(s));
    const fixId = randomUUID();
    await insertRow(db, 'site_fixes', ROWS.site_fixes(fixId, s, c, 1));
    const first = randomUUID();
    await insertRow(db, 'changes', { ...ROWS.changes(first, s, c), fix_id: fixId });
    await copies(first, 1204);
    await db.query(
      `insert into public.fix_events (id, fix_id, at, kind, check_id)
       select gen_random_uuid(), $1, now() + make_interval(secs => g), 'reopened', $2
         from generate_series(1, 1100) g`,
      [fixId, c],
    );
    const store = supabaseAlertStore(client());
    const ctx = (await store.context(c))!;
    const data = await store.data({ ...ctx, accountId: a.accountId });
    expect(data.changes).toHaveLength(1205);
    expect(new Set(data.changes.map((x) => x.id)).size).toBe(1205);
    expect(data.fixEvents).toHaveLength(1100);
  });

  it('the summary: every change of the week past 1,000, and the cap logged only past 5,000', async () => {
    const logs: unknown[] = [];
    const store = supabaseSummaryStore(client(), (event, fields) => logs.push({ event, fields }));
    const a = await paidAccount();
    const s = await site(a.accountId);
    const c = await check(s);
    const first = randomUUID();
    await insertRow(db, 'changes', {
      ...ROWS.changes(first, s, c),
      detected_at: '2026-11-10T00:00:00.000Z',
    });
    await copies(first, 1499);
    const week = ['2026-11-09T00:00:00.000Z', '2026-11-16T00:00:00.000Z'] as const;
    const read = async () =>
      (await store.sites(a.accountId, ...week)).reduce((n, x) => n + x.changes.length, 0);
    expect(await read()).toBe(1500);
    expect(logs).toEqual([]);
    await copies(first, 3500);
    expect(await read()).toBe(5000);
    expect(logs).toEqual([]);
    await copies(first, 1);
    expect(await read()).toBe(5000);
    expect(logs).toEqual([
      { event: 'summary.read_capped', fields: { account: a.accountId, rows: 5000 } },
    ]);
  });

  it('the due list: every account due, a page at a time after the last one read', async () => {
    const accounts: string[] = [];
    for (let k = 0; k < 7; k++) accounts.push((await paidAccount('Pacific/Kiritimati')).accountId);
    const store = supabaseSummaryStore(client(), () => {});
    // Monday 2026-11-16 08:30 in Kiritimati (UTC+14) is 18:30 UTC on Sunday.
    const now = new Date('2026-11-15T18:30:00.000Z');
    const seen: string[] = [];
    let after: string | null = null;
    for (let pages = 0; pages < 100; pages++) {
      const page = await store.due(now, after, 3);
      seen.push(...page.map((d) => d.accountId));
      if (page.length < 3) break;
      after = page.at(-1)!.accountId;
    }
    const mine = seen.filter((id) => accounts.includes(id));
    expect(mine.sort()).toEqual([...accounts].sort());
    expect(new Set(seen).size).toBe(seen.length);
    expect(seen).toEqual([...seen].sort());
  });
});
