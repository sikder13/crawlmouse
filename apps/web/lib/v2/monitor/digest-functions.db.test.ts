/**
 * Issue #698: the weekly digest's work over the shipped stores and mail ledger, against a PostgREST
 * stand-in over PGlite with the incident tables. The mail transport and Inngest are fakes, and no
 * request leaves this process.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Call, PostgrestOptions } from '../../../__tests__/helpers/postgrest-pglite';
import { signUp } from '../../../__tests__/v2/_lib/door-pglite';
import { hashMailAddress } from '../mail/address-hash';
import { supabaseMailLedger } from '../mail/ledger';
import { MailRetry } from '../mail/send';
import type { TransportResult } from '../mail/transport';
import type { OutgoingMail } from '../mail/types';
import { weeklyDigestTemplate } from '../mail/templates/weekly-digest';
import {
  digestDeps,
  digestWork,
  type DigestAccount,
  type DigestDeps,
  type DigestRequested,
} from './digest-functions';
import { buildFiveParts } from './five-parts';
import type { Level } from './incidents';
import { incidentStore } from './incidents-store';
import { engineOn } from './look-wiring';
import { incidentsWorld, type IncidentsWorld } from './test-support/incidents-world';
import { HOST } from './test-support/looks-world';

const ON = { V2_MONITORING_ENGINE: '1', V2_INCIDENT_ALERTS: '1' };
const PEPPER = 'p'.repeat(40);
const OWNER = 'owner@example.test';
const OTHER = 'other@example.test';
/** Friday 09:00 UTC, and a time in the week before it. */
const FRIDAY = '2026-12-04T09:00:00.000Z';
const TUESDAY = '2026-12-01T10:00:00.000Z';

let w: IncidentsWorld;
let clock: number;
let env: Record<string, string | undefined>;
let events: DigestRequested[];
let sent: OutgoingMail[];
let logs: string[];
/** What the transport answers for an address; it is sent when none is given. */
let answers: Record<string, TransportResult | (() => Promise<TransportResult>)>;

/** Puts an account on Pro with no trial, on a clock of its own. */
const pro = (accountId: string, zone = 'UTC') =>
  w.rows(
    `update public.accounts set tier = 'pro', state = 'pro', trial_variant = null, trial_ends_at = null,
       current_subscription_id = 'sub_' || id, timezone = $2, deleted_at = null,
       deletion_confirmed_at = null, purge_after = null, email_change_notes = true,
       state_history = state_history || jsonb_build_object('state', 'pro') where id = $1`,
    [accountId, zone],
  );

beforeAll(async () => {
  w = await incidentsWorld();
}, 120_000);
beforeEach(async () => {
  await w.reset();
  await w.db.exec(`
    delete from public.email_sends;
    delete from public.email_suppressions;
    delete from public.seats where role <> 'owner';
    update public.seats set email_weekly_summary = true, alert_channels = '{email}';
  `);
  await pro(w.accountId);
  await pro(w.other.accountId);
  clock = Date.parse(FRIDAY) + 11 * 60_000;
  env = { ...ON };
  events = [];
  sent = [];
  logs = [];
  answers = {};
});
afterAll(async () => {
  await w?.db.close();
});

function deps(over: Partial<DigestDeps> = {}, client: PostgrestOptions = {}): DigestDeps {
  const sb = w.client(client);
  const now = () => new Date(clock);
  const log = (event: string) => void logs.push(event);
  const mail = {
    ledger: supabaseMailLedger(sb),
    transport: {
      async send(m: OutgoingMail): Promise<TransportResult> {
        const given = answers[m.to];
        const answer = typeof given === 'function' ? await given() : given;
        if (answer && !answer.ok) return answer;
        sent.push(m);
        return answer ?? { ok: true, providerId: `mail-${sent.length}` };
      },
    },
    pepper: PEPPER,
    now,
    log,
  };
  return {
    ...digestDeps(env, sb, { engineOn }, mail),
    now,
    log,
    linkSecret: 's'.repeat(40),
    send: async (e) => void events.push(e),
    ...over,
  };
}
const work = (over: Partial<DigestDeps> = {}) => digestWork(deps(over));

const store = (accountId = w.accountId) => incidentStore({ env: ON, engineOn }, w.sb, accountId);
interface Seen {
  at?: string;
  level?: Level;
  accountId?: string;
  where?: string;
}
/** Stores one incident, told apart by what changed. */
async function seen(siteId: string, what: string, o: Seen = {}) {
  const { at = TUESDAY, level = 'worth_knowing', accountId = w.accountId, where = '/' } = o;
  const parts = buildFiveParts({
    what_changed: what,
    where,
    likely_cause: 'The pages changed',
    next_step: 'Open the fixes',
    what_tested: '12 pages',
  });
  const answer = await store(accountId).sighted(
    { site_id: siteId, cause_key: what, level },
    at,
    parts,
  );
  if (answer.step !== 'open') throw new Error(answer.step);
}
const due = (accountId = w.accountId, dueAt = FRIDAY, week = '2026-12-04') => ({
  accountId,
  dueAt,
  week,
});
const deliveries = () =>
  w.rows(
    `select site_id, account_id, incident_id, message_kind, level, channel, status, reason, attempts,
            destination_hash, destination_label, provider_message_id, idempotency_key, error_code
       from public.incident_deliveries order by site_id, destination_hash`,
  );
/** A second person on the account, who reads every site or only those given. */
async function addSeat(email: string, sites?: string[]): Promise<string> {
  const had = await w.rows(`select id from public.users where email = $1`, [email]);
  const userId = (had[0]?.id as string | undefined) ?? (await signUp(w.db, email));
  await w.tier('agency');
  const [seat] = await w.rows(
    `insert into public.seats (account_id, user_id, invited_email, role, status, accepted_at,
       client_scope_all) values ($1, $2, $3, 'developer', 'active', now(), $4) returning id`,
    [w.accountId, userId, email, sites === undefined],
  );
  for (const site of sites ?? []) {
    await w.rows(
      `insert into public.seat_sites (seat_id, site_id, account_id) values ($1, $2, $3)`,
      [seat!.id, site, w.accountId],
    );
  }
  return seat!.id as string;
}

describe('when it is due: Friday 09:00 on the account’s clock', () => {
  it.each([
    ['America/New_York', 'before the spring change', '2026-03-06T14:00:00.000Z', '2026-03-06'],
    ['America/New_York', 'after it', '2026-03-13T13:00:00.000Z', '2026-03-13'],
    ['America/New_York', 'before the autumn change', '2026-10-30T13:00:00.000Z', '2026-10-30'],
    ['America/New_York', 'after it', '2026-11-06T14:00:00.000Z', '2026-11-06'],
    ['Europe/London', 'before the spring change', '2026-03-27T09:00:00.000Z', '2026-03-27'],
    ['Europe/London', 'after it', '2026-04-03T08:00:00.000Z', '2026-04-03'],
    ['Asia/Kolkata', 'at a half hour of UTC', '2026-12-04T03:30:00.000Z', '2026-12-04'],
    ['Pacific/Auckland', 'on UTC’s Thursday', '2026-12-03T20:00:00.000Z', '2026-12-04'],
  ])('%s, %s: %s', async (zone, _when, dueAt, week) => {
    await pro(w.accountId, zone);
    const at = async (offset: number) => {
      events = [];
      clock = Date.parse(dueAt) + offset;
      await work().digestsDue(new Date(clock).toISOString());
      return events.filter((e) => e.data.accountId === w.accountId);
    };
    expect(await at(-1)).toEqual([]);
    expect(await at(0)).toEqual([
      {
        id: `incident-digest:${w.accountId}:${week}`,
        name: 'incident.digest.requested',
        data: { accountId: w.accountId, dueAt, week },
      },
    ]);
    expect(await at(3_599_999)).toHaveLength(1);
    expect(await at(3_600_000)).toEqual([]);
  });

  it('is asked for once a week by an hourly pass, through both clock changes', async () => {
    const paid = {
      state: 'pro',
      tier: 'pro',
      pastDueTier: null,
      pastDueSince: null,
      trialVariant: null,
      trialEndsAt: null,
    } as const;
    const zones = ['America/New_York', 'Europe/London', 'Australia/Lord_Howe', 'Asia/Kathmandu'];
    const accounts: DigestAccount[] = zones.map((zone) => ({ id: zone, zone, clock: paid }));
    const hourly = work({
      on: async () => true,
      rows: { ...deps().rows, accounts: async (after) => (after === null ? accounts : []) },
    });
    // Six weeks each: every change of these zones in 2026 falls in one of the two.
    for (const start of ['2026-03-02T00:11:00.000Z', '2026-09-28T00:11:00.000Z']) {
      for (let h = 0; h < 6 * 7 * 24; h++) {
        clock = Date.parse(start) + h * 3_600_000;
        await hourly.digestsDue(new Date(clock).toISOString());
      }
    }
    for (const zone of zones) {
      const mine = events.filter((e) => e.data.accountId === zone);
      expect(new Set(mine.map((e) => e.id)).size).toBe(12);
      expect(mine).toHaveLength(12);
      const wall = new Intl.DateTimeFormat('en-US', {
        timeZone: zone,
        weekday: 'short',
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23',
      });
      expect(new Set(mine.map((e) => wall.format(new Date(e.data.dueAt))))).toEqual(
        new Set(['Fri 09:00']),
      );
    }
  });

  it.each([
    ['spring', '2026-03-06T14:00:00.000Z', '2026-03-13T13:00:00.000Z'],
    ['autumn', '2026-10-30T13:00:00.000Z', '2026-11-06T14:00:00.000Z'],
  ])('covers from 09:00 to 09:00 across the %s change', async (_which, since, dueAt) => {
    await pro(w.accountId, 'America/New_York');
    clock = Date.parse(dueAt);
    const before = (iso: string) => new Date(Date.parse(iso) - 1).toISOString();
    await seen(w.siteId, 'too early', { at: before(since) });
    await seen(w.siteId, 'the first', { at: since });
    await seen(w.siteId, 'the last', { at: before(dueAt) });
    await seen(w.siteId, 'too late', { at: dueAt });
    await work().sendDigest(due(w.accountId, dueAt, dueAt.split('T')[0]!));
    expect(sent).toHaveLength(1);
    expect(sent[0]!.subject).toBe('Worth knowing this week: 2 changes on 1 site');
    expect(sent[0]!.text).toContain('the first');
    expect(sent[0]!.text).toContain('the last');
    expect(sent[0]!.text).not.toContain('too ');
  });
});

describe('what is sent', () => {
  it('is what was worth knowing, and no other level', async () => {
    await seen(w.siteId, 'grade moved');
    await seen(w.siteId, 'robots note', { level: 'for_the_record' });
    // An urgent one opens through its confirm read, so its row is put in here.
    await w.rows(
      `insert into public.incidents (site_id, opened_at, last_seen_at, level, cause_key, five_part)
       select site_id, opened_at, last_seen_at, 'urgent', 'urgent one',
              jsonb_set(five_part, '{what_changed}', '"urgent one"')
         from public.incidents where cause_key = 'grade moved'`,
    );
    expect(await work().sendDigest(due())).toEqual({ sent: 1, outcomes: ['sent'] });
    expect(sent[0]!.to).toBe(OWNER);
    expect(sent[0]!.text).toContain('grade moved');
    expect(sent[0]!.text).not.toMatch(/robots note|urgent one/);
  });

  it('is nothing for an empty week: no all-quiet note, no row, no claim', async () => {
    await seen(w.siteId, 'the week before', { at: '2026-11-26T10:00:00.000Z' });
    await seen(w.siteId, 'only a note', { level: 'for_the_record' });
    expect(await work().sendDigest(due())).toEqual({ skip: 'empty' });
    expect(sent).toEqual([]);
    expect(await deliveries()).toEqual([]);
    expect(await w.rows(`select id from public.email_sends`)).toEqual([]);
  });

  it('reads every page of a busy week', async () => {
    // Past one page of the store (200), with older ones behind them.
    await w.rows(
      `insert into public.incidents (site_id, opened_at, last_seen_at, level, cause_key, five_part)
       select $1, t, t, 'worth_knowing', 'cause ' || n, jsonb_build_object('what_changed', 'c' || n,
              'where', '/', 'likely_cause', 'x', 'next_step', 'x', 'what_tested', 'x')
         from generate_series(1, 450) n,
              lateral (select $2::timestamptz - n * interval '30 minutes' as t) at_`,
      [w.siteId, FRIDAY],
    );
    await work().sendDigest(due());
    // Seven days hold 336 half hours, both ends counted once.
    expect(sent[0]!.subject).toBe('Worth knowing this week: 336 changes on 1 site');
  });

  it('escapes what the site controls', async () => {
    await seen(w.siteId, '<img src=x onerror=alert(1)>', { where: '/"><script>x</script>' });
    await work().sendDigest(due());
    expect(sent[0]!.html).not.toMatch(/<img src=x|<script>x/);
    expect(sent[0]!.html).toContain('&lt;img src=x');
  });

  it('carries the weekly email’s unsubscribe links and no incident link or token', async () => {
    await seen(w.siteId, 'grade moved');
    await work().sendDigest(due());
    const [mail] = sent;
    expect(mail!.headers['List-Unsubscribe']).toMatch(/^<https:\/\/.+\/api\/unsubscribe\?t=/);
    expect(mail!.html).toContain('/unsubscribe?t=');
    expect(mail!.html).not.toContain('/alerts/');
  });

  it('counts an incident with no parts in the log, since it has nothing to show', async () => {
    await seen(w.siteId, 'grade moved');
    await w.rows(`update public.incidents set five_part = null`);
    expect(await work().sendDigest(due())).toEqual({ skip: 'empty' });
    expect(logs).toEqual(['digest.no_parts']);
  });
});

describe('the delivery rows', () => {
  it('name one site each and no incident, all settled by the one email', async () => {
    const second = await w.addSite('blog.lab.crawlmouse.com');
    const quiet = await w.addSite('quiet.lab.crawlmouse.com');
    await seen(w.siteId, 'shop moved');
    await seen(second, 'blog moved');
    expect(await work().sendDigest(due())).toEqual({ sent: 1, outcomes: ['sent'] });
    expect(sent).toHaveLength(1);
    expect(sent[0]!.subject).toBe('Worth knowing this week: 2 changes on 2 sites');
    expect(sent[0]!.text).toContain(HOST);
    expect(sent[0]!.text).toContain('blog.lab.crawlmouse.com');

    const hash = hashMailAddress(PEPPER, OWNER);
    const rows = await deliveries();
    expect(rows).toEqual(
      [w.siteId, second].sort().map((site) => ({
        site_id: site,
        account_id: w.accountId,
        incident_id: null,
        message_kind: 'digest',
        level: 'worth_knowing',
        channel: 'email',
        status: 'sent',
        reason: null,
        attempts: 1,
        destination_hash: hash,
        destination_label: 'o…@example.test',
        provider_message_id: 'mail-1',
        idempotency_key: `digest:${w.accountId}:${site}:2026-12-04:email:${hash}`,
        error_code: null,
      })),
    );
    expect(rows.map((r) => r.site_id)).not.toContain(quiet);
    expect(JSON.stringify(rows)).not.toContain(OWNER);
  });

  it('a repeated run in the same week sends nothing more', async () => {
    await seen(w.siteId, 'grade moved');
    await work().sendDigest(due());
    const before = await deliveries();
    expect(await work().sendDigest(due())).toEqual({ sent: 0, outcomes: ['done'] });
    // The account moved to another time zone that day: a second instant, and the same week.
    await pro(w.accountId, 'America/New_York');
    clock = Date.parse('2026-12-04T14:11:00.000Z');
    await work().digestsDue(new Date(clock).toISOString());
    const again = events.find((e) => e.data.accountId === w.accountId)!;
    expect(again.data).toMatchObject({ dueAt: '2026-12-04T14:00:00.000Z', week: '2026-12-04' });
    expect(await work().sendDigest(again.data)).toEqual({ sent: 0, outcomes: ['done'] });
    expect(sent).toHaveLength(1);
    expect(await deliveries()).toEqual(before);
  });

  it('the next week is a digest of its own', async () => {
    await seen(w.siteId, 'grade moved');
    await seen(w.siteId, 'moved again', { at: '2026-12-08T10:00:00.000Z' });
    await work().sendDigest(due());
    clock = Date.parse('2026-12-11T09:11:00.000Z');
    await work().sendDigest(due(w.accountId, '2026-12-11T09:00:00.000Z', '2026-12-11'));
    expect(sent).toHaveLength(2);
    expect(sent[1]!.text).toContain('moved again');
    expect(sent[1]!.text).not.toContain('grade moved');
    expect(await deliveries()).toHaveLength(2);
  });

  it('a send worth retrying is kept as failed, and the next run sends it once', async () => {
    await addSeat('dev@example.test');
    await seen(w.siteId, 'grade moved');
    answers = { [OWNER]: { ok: false, code: 'provider_503', retryable: true } };
    await expect(work().sendDigest(due())).rejects.toBeInstanceOf(MailRetry);
    // The other recipient was not held up.
    expect(sent.map((m) => m.to)).toEqual(['dev@example.test']);
    const ofOwner = async () =>
      (await deliveries()).find((r) => r.destination_hash === hashMailAddress(PEPPER, OWNER));
    expect(await ofOwner()).toMatchObject({
      status: 'failed',
      reason: 'send_retrying',
      error_code: 'provider_503',
      attempts: 1,
    });
    answers = {};
    clock += 60_000;
    const { outcomes } = (await work().sendDigest(due())) as { outcomes: string[] };
    expect([...outcomes].sort()).toEqual(['done', 'sent']);
    expect(sent.map((m) => m.to)).toEqual(['dev@example.test', OWNER]);
    expect(await ofOwner()).toMatchObject({ status: 'sent', reason: null, attempts: 2 });
  });

  it('stops after the ledger’s three attempts', async () => {
    await seen(w.siteId, 'grade moved');
    answers = { [OWNER]: { ok: false, code: 'provider_503', retryable: true } };
    for (let n = 0; n < 3; n++) {
      await expect(work().sendDigest(due())).rejects.toBeInstanceOf(MailRetry);
      clock += 60_000;
    }
    expect(await work().sendDigest(due())).toEqual({ sent: 0, outcomes: ['exhausted'] });
    expect(await deliveries()).toMatchObject([
      { status: 'failed', reason: 'send_exhausted', attempts: 4 },
    ]);
    expect(await work().sendDigest(due())).toEqual({ sent: 0, outcomes: ['failed'] });
    expect(sent).toEqual([]);
  });

  it('a run that died after the email went is settled from the ledger, with no second email', async () => {
    const late = await w.addSite('late.lab.crawlmouse.com');
    await seen(w.siteId, 'grade moved');
    const dies = deps();
    const real = dies.store(w.accountId);
    dies.store = () => ({
      ...real,
      settle: async () => {
        throw new Error('died');
      },
    });
    await expect(digestWork(dies).sendDigest(due())).rejects.toThrow('died');
    expect(sent).toHaveLength(1);
    expect(await deliveries()).toMatchObject([{ status: 'pending', attempts: 1 }]);
    // Stored only now: it is in no email, and its row says so.
    await seen(late, 'stored late');
    expect(await work().sendDigest(due())).toEqual({ sent: 0, outcomes: ['done'] });
    expect(sent).toHaveLength(1);
    const rows = new Map((await deliveries()).map((r) => [r.site_id, r]));
    expect(rows.get(w.siteId)).toMatchObject({ status: 'sent', provider_message_id: 'mail-1' });
    expect(rows.get(late)).toMatchObject({ status: 'failed', reason: 'not_in_digest' });
  });

  it('two runs at once send one email', async () => {
    await seen(w.siteId, 'grade moved');
    const runs = await Promise.allSettled([work().sendDigest(due()), work().sendDigest(due())]);
    expect(runs.some((r) => r.status === 'fulfilled')).toBe(true);
    clock += 60_000;
    await work().sendDigest(due());
    expect(sent).toHaveLength(1);
    expect(await deliveries()).toMatchObject([{ status: 'sent' }]);
  });
});

describe('who gets it', () => {
  beforeEach(() => seen(w.siteId, 'shop moved'));

  it('one email per recipient, each with the sites that person may read', async () => {
    const second = await w.addSite('blog.lab.crawlmouse.com');
    await seen(second, 'blog moved');
    await addSeat('dev@example.test', [second]);
    await work().sendDigest(due());
    expect(sent.map((m) => m.to).sort()).toEqual(['dev@example.test', OWNER]);
    const dev = sent.find((m) => m.to === 'dev@example.test')!;
    expect(dev.text).toContain('blog moved');
    expect(dev.text).not.toMatch(/shop moved|shop\.lab/);
    expect(await deliveries()).toHaveLength(3);
  });

  it.each([
    ['the weekly email', `update public.seats set email_weekly_summary = false`],
    ['alerts by email', `update public.seats set alert_channels = '{}'`],
    ['the account’s change notes', `update public.accounts set email_change_notes = false`],
    ['a seat that was removed', `update public.seats set status = 'removed', removed_at = now()`],
  ])('nobody who turned off %s', async (_what, sql) => {
    await w.rows(sql);
    expect(await work().sendDigest(due())).toEqual({ skip: 'no_recipients' });
    expect([sent, await deliveries()]).toEqual([[], []]);
  });

  it('its own unsubscribe link stops the next one', async () => {
    await w.rows(`select public.unsubscribe_seat($1, 'summary')`, [w.seatId]);
    expect(await work().sendDigest(due())).toEqual({ skip: 'no_recipients' });
  });

  it('nobody at an address that bounced', async () => {
    await w.rows(`select public.record_email_suppression($1, 'hard_bounce', now())`, [
      hashMailAddress(PEPPER, OWNER),
    ]);
    expect(await work().sendDigest(due())).toEqual({ sent: 0, outcomes: ['suppressed'] });
    expect(sent).toEqual([]);
    expect(await deliveries()).toMatchObject([{ status: 'failed', reason: 'address_suppressed' }]);
  });

  it('no account that is free, deleted or marked for deletion', async () => {
    const ask = async () => {
      events = [];
      await work().digestsDue(new Date(clock).toISOString());
      return events.map((e) => e.data.accountId);
    };
    expect(await ask()).toContain(w.accountId);
    await w.tier('free');
    expect(await ask()).not.toContain(w.accountId);
    expect(await work().sendDigest(due())).toEqual({ skip: 'free' });
    await pro(w.accountId);
    for (const gone of [
      `deletion_confirmed_at = now(), purge_after = now() + interval '30 days'`,
      `deletion_confirmed_at = null, purge_after = null, deleted_at = now()`,
    ]) {
      await w.rows(`update public.accounts set ${gone} where id = $1`, [w.accountId]);
      expect(await ask()).not.toContain(w.accountId);
      expect(await work().sendDigest(due())).toEqual({ skip: 'no_account' });
    }
    expect([sent, await deliveries()]).toEqual([[], []]);
  });

  it('nothing about a site that was removed', async () => {
    const second = await w.addSite('blog.lab.crawlmouse.com');
    await seen(second, 'blog moved');
    await w.rows(`update public.sites set removed_at = now() where id = $1`, [w.siteId]);
    await work().sendDigest(due());
    expect(sent[0]!.text).toContain('blog moved');
    expect(sent[0]!.text).not.toContain('shop moved');
    await w.rows(`update public.sites set removed_at = now()`);
    clock += 7 * 86_400_000;
    expect(await work().sendDigest(due())).toEqual({ skip: 'empty' });
  });

  it('nothing about a site removed between its row and the email', async () => {
    const second = await w.addSite('blog.lab.crawlmouse.com');
    await seen(second, 'blog moved');
    const d = deps();
    const real = d.store(w.accountId);
    d.store = () => ({
      ...real,
      claim: async (key, at) => {
        await w.rows(`update public.sites set removed_at = now() where id = $1`, [w.siteId]);
        return real.claim(key, at);
      },
    });
    expect(await digestWork(d).sendDigest(due())).toMatchObject({ sent: 1 });
    expect(sent[0]!.text).toContain('blog moved');
    expect(sent[0]!.text).not.toContain('shop moved');
  });

  it('nobody without a mailer or a link secret, and nothing is stored', async () => {
    const { mail } = deps();
    const none = work({ mail: { ...mail, transport: null } });
    expect(await none.sendDigest(due())).toEqual({ skip: 'unconfigured' });
    expect(await work({ linkSecret: null }).sendDigest(due())).toEqual({ skip: 'no_link_secret' });
    expect(logs).toEqual(['digest.unconfigured', 'digest.no_link_secret']);
    expect(await deliveries()).toEqual([]);
  });
});

describe('X7: accounts whose sites look alike', () => {
  it('each digest holds its own account’s incidents alone', async () => {
    // The same site name under two lab hosts, the same display name, and one host both accounts keep.
    const siteOf = async (accountId: string, host: string) =>
      (
        await w.rows(`insert into public.sites (account_id, host) values ($1, $2) returning id`, [
          accountId,
          host,
        ])
      )[0]!.id as string;
    const mine = [w.siteId, await siteOf(w.accountId, 'store.a.lab.crawlmouse.com')];
    const theirs = [
      await siteOf(w.other.accountId, HOST),
      await siteOf(w.other.accountId, 'store.b.lab.crawlmouse.com'),
    ];
    await w.rows(`update public.sites set client_name = 'Shop'`);
    const { accountId } = w.other;
    for (const [i, site] of mine.entries()) await seen(site, `mine ${i}`);
    for (const [i, site] of theirs.entries()) await seen(site, `theirs ${i}`, { accountId });

    await work().digestsDue(new Date(clock).toISOString());
    expect(events.map((e) => e.data.accountId).sort()).toEqual([w.accountId, accountId].sort());
    for (const e of events) await work().sendDigest(e.data);

    expect(sent.map((m) => m.to).sort()).toEqual([OTHER, OWNER]);
    const to = (address: string) => sent.find((m) => m.to === address)!;
    for (const body of [to(OWNER).text, to(OWNER).html]) {
      for (const own of ['mine 0', 'mine 1', ...mine]) expect(body).toContain(own);
      for (const not of ['theirs', 'store.b.', ...theirs]) expect(body).not.toContain(not);
    }
    for (const body of [to(OTHER).text, to(OTHER).html]) {
      for (const own of ['theirs 0', 'theirs 1', ...theirs]) expect(body).toContain(own);
      for (const not of ['mine', 'store.a.', ...mine]) expect(body).not.toContain(not);
    }
    const pairs = (await deliveries()).map((r) => `${r.account_id} ${r.site_id}`).sort();
    expect(pairs).toEqual(
      [...mine.map((s) => `${w.accountId} ${s}`), ...theirs.map((s) => `${accountId} ${s}`)].sort(),
    );
  });
});

describe('the switch', () => {
  beforeEach(() => seen(w.siteId, 'grade moved'));

  it.each<[string, Record<string, string>]>([
    ['unset', {}],
    ['on for looks alone', { V2_MONITORING_ENGINE: '1' }],
    ['on for incidents alone', { V2_INCIDENT_ALERTS: '1' }],
    ['set to another value', { ...ON, V2_INCIDENT_ALERTS: 'true' }],
  ])('%s: nothing is read or sent', async (_what, off) => {
    env = off;
    const log: Call[][] = [];
    const mine = digestWork(deps({}, { log }));
    expect(await mine.digestsDue(new Date(clock).toISOString())).toEqual({ skip: 'off' });
    expect(await mine.sendDigest(due())).toEqual({ skip: 'off' });
    expect([log, events, sent]).toEqual([[], [], []]);
  });

  it('in preview, is on for the accounts of the users named and for no other', async () => {
    env = { ...ON, V2_INCIDENT_ALERTS: ' preview ', V2_SPRINT_PREVIEW_USERS: w.other.userId };
    await work().digestsDue(new Date(clock).toISOString());
    expect(events.map((e) => e.data.accountId)).toEqual([w.other.accountId]);
    expect(await work().sendDigest(due())).toEqual({ skip: 'off' });
    env = { ...env, V2_SPRINT_PREVIEW_USERS: w.userId };
    expect(await work().sendDigest(due())).toMatchObject({ sent: 1 });
  });

  it('turned off under way, sends nothing, whichever ask it is turned off before', async () => {
    let asks = 0;
    let offFrom = Number.POSITIVE_INFINITY;
    /** The work with a switch that goes off at the `offFrom`th ask, wherever that ask is made. */
    const switching = () => {
      asks = 0;
      const on = async () => (asks += 1) < offFrom;
      const d = deps({ on });
      const gate = { env: ON, engineOn: on };
      return digestWork({ ...d, store: (id) => incidentStore(gate, w.sb, id) });
    };
    const clear = () =>
      w.db.exec(`delete from public.incident_deliveries; delete from public.email_sends;`);
    // How many asks come before the email goes.
    let before = 0;
    answers = {
      [OWNER]: async () => {
        before = asks;
        return { ok: true, providerId: 'p' };
      },
    };
    await switching().sendDigest(due());
    expect(sent).toHaveLength(1);
    expect(before).toBeGreaterThan(4);
    for (offFrom = 1; offFrom <= before; offFrom++) {
      await clear();
      sent = [];
      await switching().sendDigest(due());
      expect(sent, `off from ask ${offFrom}`).toEqual([]);
    }
  });

  it('a plan that ended after the run began sends nothing', async () => {
    const d = deps();
    const { account } = d.rows;
    let asked = 0;
    d.rows.account = async (id) => {
      asked += 1;
      if (asked === 2) await w.tier('free');
      return account(id);
    };
    expect(await digestWork(d).sendDigest(due())).toEqual({
      sent: 0,
      outcomes: ['nothing_to_send'],
    });
    expect(asked).toBe(2);
    expect(sent).toEqual([]);
    expect(await deliveries()).toMatchObject([{ status: 'failed' }]);
  });
});

describe('the incident page (issue #703)', () => {
  // As the digest would be if it linked to an incident: the shipped one links to sites and changes.
  const linking: typeof weeklyDigestTemplate = (input) => {
    const mail = weeklyDigestTemplate(input);
    return { ...mail, text: `${mail.text}\nhttps://crawlmouse.com/alerts/${w.siteId}` };
  };

  it('is not linked to, so the digest is sent while the page cannot show an incident', async () => {
    await seen(w.siteId, 'AI readability moved from B to C');
    expect(await work({ pageReady: false }).sendDigest(due())).toMatchObject({ sent: 1 });
    expect(sent[0]!.html + sent[0]!.text).not.toContain('/alerts/');
  });

  it('holds a digest that links to an incident until it is ready, as it ships', async () => {
    await seen(w.siteId, 'AI readability moved from B to C');
    const held = digestWork(deps({ pageReady: false }), linking);
    expect(await held.sendDigest(due())).toMatchObject({ sent: 0 });
    expect(sent).toEqual([]);
    await w.rows(`delete from public.email_sends`);
    await w.rows(`delete from public.incident_deliveries`);
    // Production gives no `pageReady`, so the digest reads INCIDENT_PAGE_READY.
    expect(deps().pageReady).toBeUndefined();
    expect(await digestWork(deps(), linking).sendDigest(due())).toMatchObject({ sent: 1 });
  });
});
