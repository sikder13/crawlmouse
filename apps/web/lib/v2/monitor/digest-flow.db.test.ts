/**
 * Issue #698, end to end over lab sites' data: two checks of shop.lab.crawlmouse.com and one of a second
 * lab site leave grade changes, the incident engine turns them into incidents, the hourly pass finds the
 * account due on Friday at 09:00 in New York, and its owner gets one email about both sites. Another
 * account with a lab site of its own gets its own. The transport is a fake and nothing is sent.
 */
import { afterAll, beforeAll, expect, it } from 'vitest';
import { supabaseMailLedger } from '../mail/ledger';
import type { OutgoingMail } from '../mail/types';
import { supabaseDeliveryRows } from '../record/delivery-rows';
import { readDeliveries } from '../record/read-deliveries';
import { digestDeps, digestWork, type DigestRequested } from './digest-functions';
import { incidentDeps, incidentWork } from './incident-functions';
import { engineOn, pagesDeps, robotsDeps } from './look-wiring';
import { incidentsWorld, type IncidentsWorld } from './test-support/incidents-world';
import { HOST } from './test-support/looks-world';

let w: IncidentsWorld;
beforeAll(async () => {
  w = await incidentsWorld();
}, 120_000);
afterAll(async () => {
  await w?.db.close();
});

it('a week of lab-site checks becomes one email per account, once', async () => {
  const env = {
    V2_MONITORING_ENGINE: 'preview',
    V2_INCIDENT_ALERTS: 'preview',
    V2_SPRINT_PREVIEW_USERS: `${w.userId},${w.other.userId}`,
  };
  await w.rows(
    `update public.accounts set tier = 'pro', state = 'pro', trial_variant = null, trial_ends_at = null,
       current_subscription_id = 'sub_' || id, timezone = 'America/New_York',
       state_history = state_history || jsonb_build_object('state', 'pro') where id in ($1, $2)`,
    [w.accountId, w.other.accountId],
  );
  const blog = await w.addSite('blog.lab.crawlmouse.com');
  let clock = Date.parse('2026-11-03T15:00:00.000Z');

  /** A finished check of a site whose AI readability moved, then the engine over it. */
  async function checked(
    siteId: string,
    at: string,
    from: string,
    to: string,
    source: string | null = null,
  ) {
    const [row] = await w.rows(
      `insert into public.checks (site_id, status, trigger, grade_version, started_at, finished_at,
         failure_reason, crawlers)
       values ($1, 'failed', 'manual', '2.0.0', $2, $2, 'internal', '[]') returning id`,
      [siteId, at],
    );
    const checkId = row!.id as string;
    const delta = { from_score: 85, to_score: 70, from_grade: from, to_grade: to };
    await w.rows(
      `insert into public.changes (site_id, check_id, detected_at, kind, subject, summary, "where",
         pages_affected, grade_deltas, source)
       values ($1, $2, $3, 'changed', 'grade', 'A grade moved', 'all pages', 12, $4, $5)`,
      [siteId, checkId, at, JSON.stringify([{ grade: 'ai_readability', ...delta }]), source],
    );
    clock = Date.parse(at);
    const engine = incidentWork({
      ...incidentDeps(env, w.sb, { engineOn, robotsDeps, pagesDeps }),
      now: () => clock,
      send: async () => undefined,
    });
    expect(await engine.evaluate({ siteId, checkId })).toMatchObject({ opened: 1 });
  }
  await checked(w.siteId, '2026-11-03T15:00:00.000Z', 'B', 'C', 'full_audit');
  await checked(blog, '2026-11-04T15:00:00.000Z', 'A', 'B', 'fix_retest');
  // As a check's changes are written today: with no source.
  await checked(w.other.siteId, '2026-11-05T15:00:00.000Z', 'C', 'D');
  expect(
    await w.rows(`select site_id, seen_source from public.incidents order by opened_at`),
  ).toEqual([
    { site_id: w.siteId, seen_source: 'full_audit' },
    { site_id: blog, seen_source: 'fix_retest' },
    { site_id: w.other.siteId, seen_source: null },
  ]);

  const events: DigestRequested[] = [];
  const sent: OutgoingMail[] = [];
  const now = () => new Date(clock);
  const digest = digestWork({
    ...digestDeps(
      env,
      w.sb,
      { engineOn },
      {
        ledger: supabaseMailLedger(w.sb),
        transport: {
          async send(mail) {
            sent.push(mail);
            return { ok: true, providerId: `lab-${sent.length}` };
          },
        },
        pepper: 'p'.repeat(40),
        now,
        log: () => undefined,
      },
    ),
    now,
    linkSecret: 's'.repeat(40),
    // As Inngest does, an event id already taken is dropped.
    send: async (e) => void (events.some((had) => had.id === e.id) || events.push(e)),
  });

  // The hourly pass, from Thursday evening to Friday evening. The clocks went back that Sunday.
  for (let hour = 0; hour < 24; hour++) {
    clock = Date.parse('2026-11-05T23:11:00.000Z') + hour * 3_600_000;
    const had = events.length;
    await digest.digestsDue(now().toISOString());
    for (const e of events.filter((_, i) => i >= had)) await digest.sendDigest(e.data);
  }
  expect(events.map((e) => e.data.dueAt)).toEqual([
    '2026-11-06T14:00:00.000Z',
    '2026-11-06T14:00:00.000Z',
  ]);
  for (const e of events) {
    expect(await digest.sendDigest(e.data)).toEqual({ sent: 0, outcomes: ['done'] });
  }

  expect(sent.map((m) => m.to).sort()).toEqual(['other@example.test', 'owner@example.test']);
  const mine = sent.find((m) => m.to === 'owner@example.test')!;
  const theirs = sent.find((m) => m.to === 'other@example.test')!;
  expect(mine.subject).toBe('Worth knowing this week: 2 changes on 2 sites');
  expect(mine.text).toContain('What we saw from 30 Oct to 6 Nov.');
  expect(mine.text).toContain(`${HOST}: 1 change`);
  expect(mine.text).toContain('AI readability moved from B to C');
  expect(mine.text).toContain('blog.lab.crawlmouse.com: 1 change');
  expect(mine.text).not.toContain('client-1.lab');
  expect(theirs.subject).toBe('Worth knowing this week: 1 change on 1 site');
  expect(theirs.text).toContain('AI readability moved from C to D');
  expect(theirs.text).not.toMatch(/shop\.lab|blog\.lab/);
  // Sites are listed by host: the blog, then the shop.
  expect(mine.text.match(/How it was seen: .*/g)).toEqual([
    'How it was seen: Fix retest',
    'How it was seen: Full audit',
  ]);
  for (const label of ['Fix retest', 'Full audit']) expect(mine.html).toContain(`>${label}</p>`);
  expect(theirs.text + theirs.html).not.toContain('How it was seen');

  const rowsOf = (accountId: string, siteId: string) =>
    readDeliveries(supabaseDeliveryRows({ env, engineOn }, w.sb, accountId), { siteId });
  const id = `lab-${sent.indexOf(mine) + 1}`;
  for (const siteId of [w.siteId, blog]) {
    expect(await rowsOf(w.accountId, siteId)).toMatchObject([
      {
        site_id: siteId,
        incident_id: null,
        message_kind: 'digest',
        status: 'sent',
        provider_message_id: id,
      },
    ]);
  }
  expect(await rowsOf(w.other.accountId, w.other.siteId)).toHaveLength(1);
  expect(await rowsOf(w.accountId, w.other.siteId)).toEqual([]);
});
