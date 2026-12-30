/**
 * Issue #703: the incident functions as they are registered, and the old alerts beside them, over the
 * shipped stores and a lab site's data (shop.lab.crawlmouse.com). Inngest is a queue in this process that
 * starts each function by its own triggers. The site's robots.txt, the worker, mail and Slack are local.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { safeFetch } from '@crawlmouse/engine/v2/pipeline';
import { createRobotsReadFn } from '../../../../../inngest/looks';
import { insertRow, LINEAGE, ROWS } from '../../../__tests__/helpers/v2-check-tables';
import type { WorkerClient } from '../../worker-client/types';
import { readEvents } from '../record/read-events';
import { recordEvent } from '../record/record-event';
import { deliverAlert, type AlertDeps } from './alerts';
import { supabaseAlertStore, supabaseEarlierAlerts } from './alerts-store';
import { digestDeps } from './digest-functions';
import { INCIDENT_PAGE_READY } from './incident-delivery';
import { incidentDeps } from './incident-functions';
import { engineHas, incidentFunctionsOver, incidentSteps } from './incident-wiring';
import { incidentStore } from './incidents-store';
import { supabaseLookStore } from './look-store';
import { engineOn, pagesDeps, robotsDeps } from './look-wiring';
import { robotsWork } from './robots-functions';
import { supabaseSentinelStore } from './sentinel-store';
import { deliveryWorld, ON, type DeliveryWorld } from './test-support/delivery-world';
import { HOST } from './test-support/looks-world';

const OPEN = 'User-agent: *\nDisallow: /cart\n';
const BLOCKED = `${OPEN}\nUser-agent: Googlebot\nDisallow: /\n`;
const DAY = Date.parse('2026-12-01T00:00:00.000Z');
const at = (hour: number, minute = 0) => DAY + (hour * 60 + minute) * 60_000;

type Event = { id?: string; name?: string; ts?: number; data?: unknown };
interface Fn {
  fn(ctx: unknown): Promise<unknown>;
  getConfig(o: { baseUrl: URL; appPrefix: string }): {
    id: string;
    triggers: { event?: string; expression?: string }[];
  }[];
}

let w: DeliveryWorld;
let body: string;
let pageReady: boolean;
let queue: Event[];
let taken: Set<string>;
let ran: string[];

beforeAll(async () => {
  w = await deliveryWorld();
  await insertRow(w.db, 'measurement_lineages', ROWS.measurement_lineages(LINEAGE, 0xaa));
}, 120_000);
beforeEach(async () => {
  await w.fresh();
  for (const t of ['alert_events', 'slack_sends', 'site_fixes', 'checks']) {
    await w.rows(`delete from public.${t}`);
  }
  body = OPEN;
  pageReady = true;
  queue = [];
  taken = new Set();
  ran = [];
});
afterAll(async () => {
  await w?.db.close();
});

const fetch = (async () => ({ status: 200, body })) as unknown as typeof safeFetch;
/** The worker's confirm read: every crawler asked for is refused, and a browser is served. */
let asked: { url: string }[] = [];
const worker = {
  postBatch: async (b: { check_id: string; pages: { url: string }[] }) => {
    asked = b.pages;
    return { batch_id: `${b.check_id}:0`, signals: false };
  },
  pollBatch: async () => ({
    status: 'done',
    result: {
      kind: 'access',
      access_tests: asked.map(({ url }) => ({
        identity_role: 'crawler',
        ua: 'OAI-SearchBot',
        page_url: url,
        verdict: 'blocked_by_ua_rule',
        raw_status: 403,
        word_count: null,
      })),
    },
  }),
} as unknown as WorkerClient;

/** As Inngest does, an event id already taken is dropped. */
const send = async (e: Event) => {
  if (e.id !== undefined && taken.has(e.id)) return;
  if (e.id !== undefined) taken.add(e.id);
  queue.push(e);
};

const engine = () => ({
  ...incidentDeps(w.env, w.sb, { engineOn, robotsDeps, pagesDeps }),
  paused: () => false,
  now: () => w.clock,
  fetch,
  global: async () => true,
  worker: () => worker,
  nonce: () => 'n'.repeat(32),
  send,
});
const wiring = () => ({
  sb: () => w.sb,
  engine,
  delivery: () => w.deps({ pageReady }),
  digest: () => ({
    ...digestDeps(w.env, w.sb, { engineOn }, w.deps().mail),
    now: () => new Date(w.clock),
    linkSecret: 'u'.repeat(40),
    send,
  }),
});
const looks = () =>
  createRobotsReadFn(
    robotsWork({
      on: (accountId) => engineOn(w.env, w.sb, accountId),
      paused: () => false,
      now: () => w.clock,
      sites: supabaseSentinelStore(w.sb),
      looks: supabaseLookStore(w.sb),
      global: async () => true,
      record: (e) => recordEvent(w.sb, e),
      fetch,
      send: async () => undefined,
    }),
  );

const configOf = (fn: Fn) =>
  fn.getConfig({ baseUrl: new URL('https://crawlmouse.com/api'), appPrefix: 'crawlmouse' })[0]!;
const starts = (fn: Fn, e: Event) =>
  configOf(fn).triggers.some(
    (t) =>
      t.event === e.name &&
      (t.expression === undefined ||
        t.expression.includes(`'${(e.data as { function_id?: string }).function_id}'`)),
  );

/** Runs what an event starts, and all that follows from it, moving the clock over each wait. */
async function play(event: Event) {
  await send(event);
  while (queue.length > 0) {
    const e = queue.shift()!;
    for (const fn of [looks(), ...incidentFunctionsOver(wiring())] as unknown as Fn[]) {
      if (!starts(fn, e)) continue;
      const { id } = configOf(fn);
      ran.push(id.replace('crawlmouse-crawlmouse.', ''));
      const until = (ms: number) => void (w.clock = Math.max(w.clock, ms));
      const result = await fn.fn({
        event: e,
        step: {
          run: async (_id: string, work: () => Promise<unknown>) =>
            JSON.parse(JSON.stringify(await work())),
          sleep: async (_id: string, ms: number) => until(w.clock + ms),
          sleepUntil: async (_id: string, when: string) => until(Date.parse(when)),
          sendEvent: async (_id: string, events: Event[]) => {
            for (const next of events) await send(next);
          },
        },
      });
      const data = { function_id: id, run_id: randomUUID(), event: e, result };
      await send({ name: 'inngest/function.finished', data });
    }
  }
}

/** The hourly read of one hour of 1 December, and what follows from it. */
async function hour(n: number) {
  w.clock = at(n, 37);
  await play({
    name: 'look.robots.requested',
    data: { siteId: w.siteId, hour: new Date(at(n)).toISOString() },
  });
}

/** A finished check and its changes, each `[row, …]` over the fixture's own. */
async function check(
  o: { id?: string; before?: string | null; when: number; verdicts?: Record<string, string> },
  ...changes: Record<string, unknown>[]
) {
  const id = o.id ?? randomUUID();
  const finished_at = new Date(o.when).toISOString();
  const crawlers = Object.entries(o.verdicts ?? {}).map(([ua, verdict]) => ({ ua, verdict }));
  await insertRow(w.db, 'checks', {
    ...ROWS.checks(id, w.siteId),
    previous_check_id: o.before ?? null,
    started_at: finished_at,
    finished_at,
    crawlers,
  });
  const ids: string[] = [];
  for (const change of changes) {
    const changeId = randomUUID();
    ids.push(changeId);
    await insertRow(w.db, 'changes', {
      ...ROWS.changes(changeId, w.siteId, id),
      previous_check_id: o.before ?? null,
      detected_at: finished_at,
      ua: null,
      fix_id: null,
      ...change,
    });
  }
  return { id, ids };
}

const alerts = (over: Partial<AlertDeps> = {}): AlertDeps => ({
  store: supabaseAlertStore(w.sb),
  mail: w.deps().mail,
  linkSecret: 'u'.repeat(40),
  unsubscribeLinks: w.deps().unsubscribeLinks,
  postSlack: w.deps().postSlack,
  capture: async () => undefined,
  log: () => undefined,
  now: () => new Date(w.clock),
  engineHas: engineHas(engine, pageReady),
  ...over,
});
/** The old alert of a check, on both channels: what each answered. */
const oldAlert = async (checkId: string, over: Partial<AlertDeps> = {}) =>
  Promise.all(
    (['email', 'slack'] as const).map(async (channel) => {
      const { status, reason } = {
        reason: null,
        ...(await deliverAlert(alerts(over), checkId, channel)),
      };
      return [channel, status, reason].filter((x) => x !== null).join(' ');
    }),
  );
const HELD = ['email suppressed engine_on', 'slack suppressed engine_on'];
const SENT = ['email sent', 'slack sent'];
const recorded = async () =>
  (
    await w.rows(
      `select r.kind, e.channel, e.status, e.reason from public.alert_events e
         join public.alert_rules r on r.id = e.rule_id order by r.kind, e.channel`,
    )
  ).map((r) => [r.kind, r.channel, r.status, r.reason].filter((x) => x !== null).join(' '));

const incidents = async () =>
  (await incidentStore({ env: ON, engineOn }, w.sb, w.accountId).incidents()).incidents;
/** What was sent: a line per mail and per Slack message, and nothing sent before it. */
function told() {
  const said = [...w.mails.map((m) => m.subject), ...w.posts.map((p) => p.text.split('\n')[0]!)];
  w.mails.length = 0;
  w.posts.length = 0;
  return said.sort();
}

const blocked = (ua: string) => ({
  kind: 'opened',
  subject: 'crawler_access',
  severity: 'bad',
  summary: `${ua}: allowed → blocked`,
  ua,
});
const orphans = {
  kind: 'opened',
  subject: 'orphans',
  severity: 'warn',
  summary: '3 new orphan pages',
};

/** A check that found one crawler blocked by the site, after one that found it let in. */
async function blockingCheck(...more: Record<string, unknown>[]) {
  const first = await check({ when: at(8), verdicts: { 'OAI-SearchBot': 'allowed' } });
  w.clock = at(10, 2);
  return check(
    {
      when: at(10),
      before: first.id,
      verdicts: { 'OAI-SearchBot': 'blocked_by_ua_rule' },
    },
    blocked('OAI-SearchBot'),
    ...more,
  );
}
const finished = (checkId: string) => ({
  name: 'check.finished',
  data: { checkId, siteId: w.siteId, accountId: w.accountId, status: 'finished' },
});

it('end to end on shop.lab.crawlmouse.com: blocked, confirmed, told once, let in, told once', async () => {
  expect(HOST).toBe('shop.lab.crawlmouse.com');
  await hour(9);
  expect(told()).toEqual([]);

  // robots.txt shuts Googlebot out: the read, its evaluation, the confirm read, then the message.
  body = BLOCKED;
  ran = [];
  await hour(10);
  expect(ran).toEqual([
    'look.robots-read',
    'incident.evaluate',
    'incident.confirm',
    'incident.deliver',
  ]);
  const urgent = `Urgent: Googlebot is blocked on ${HOST}`;
  expect(told()).toEqual([`Crawlmouse: Urgent on ${HOST}`, urgent, urgent]);

  // A check finds the same block. The incident has told it, so the old alert does not.
  const first = await check({ when: at(8), verdicts: { Googlebot: 'allowed' } });
  const second = await check(
    { when: at(10, 50), before: first.id, verdicts: { Googlebot: 'disallowed_by_robots' } },
    blocked('Googlebot'),
  );
  w.clock = at(10, 55);
  await play(finished(second.id));
  expect(await oldAlert(second.id)).toEqual(HELD);
  expect(await oldAlert(second.id)).toEqual(HELD);
  expect(await recorded()).toEqual([
    'crawler_blocked email suppressed engine_on',
    'crawler_blocked slack suppressed engine_on',
  ]);
  await hour(11);
  expect(told()).toEqual([]);

  body = OPEN;
  await hour(12);
  const back = `Googlebot is allowed again on ${HOST}, after 1 h 58 min`;
  expect(told()).toEqual([`Crawlmouse: Recovered on ${HOST}`, back, back]);
  await hour(13);
  expect(told()).toEqual([]);

  const [incident, ...more] = await incidents();
  expect(more).toEqual([]);
  expect(incident).toMatchObject({ level: 'urgent', close_reason: 'recovered' });
  // How it was seen came with the incident to its message.
  const sources = await w.rows(
    `select distinct source from public.changes where look_id is not null`,
  );
  expect(sources).toEqual([{ source: 'hourly_robots_read' }]);
  expect(await readEvents(w.sb, w.siteId, new Date(w.clock))).toHaveLength(3);
});

describe('a cause a check finds, with both switches on and the page ready', () => {
  it('is one incident message and no old one', async () => {
    const { id } = await blockingCheck();
    await play(finished(id));
    const urgent = `Urgent: OAI-SearchBot is blocked on ${HOST}`;
    expect(told()).toEqual([`Crawlmouse: Urgent on ${HOST}`, urgent, urgent]);
    expect(await oldAlert(id)).toEqual(HELD);
    expect(told()).toEqual([]);
    expect(await incidents()).toHaveLength(1);
  });

  it('is left out whichever runs first, the old alert or the engine', async () => {
    const { id } = await blockingCheck();
    expect(await oldAlert(id)).toEqual(HELD);
    await play(finished(id));
    expect(await oldAlert(id)).toEqual(HELD);
    expect(told()).toHaveLength(3);
  });

  it('beside new orphan pages: the old message names the orphan change alone', async () => {
    const { id, ids } = await blockingCheck(orphans);
    expect(await oldAlert(id)).toEqual(SENT);
    expect(w.mails).toHaveLength(2);
    for (const text of [...w.mails.map((m) => m.text), ...w.posts.map((p) => p.text)]) {
      expect(text).toContain('3 new orphan pages');
      expect(text).not.toContain('OAI-SearchBot');
    }
    expect(await recorded()).toEqual([
      'crawler_blocked email suppressed engine_on',
      'crawler_blocked slack suppressed engine_on',
      'new_orphans email sent',
      'new_orphans slack sent',
    ]);
    const [row] = await w.rows(
      `select change_ids from public.alert_events where status = 'sent' and channel = 'email'`,
    );
    expect(row!.change_ids).toEqual([ids[1]]);
    // The dispatch again sends nobody twice, and records the same.
    const before = await recorded();
    expect(await oldAlert(id)).toEqual(SENT);
    expect([w.mails.length, w.posts.length]).toEqual([2, 1]);
    expect(await recorded()).toEqual(before);
  });
});

describe('the old alert is sent as today', () => {
  const PREVIEW = { V2_MONITORING_ENGINE: '1', V2_INCIDENT_ALERTS: 'preview' };
  const NOBODY = '00000000-0000-4000-8000-000000000001';

  it.each<[string, Record<string, string>]>([
    ['with both switches off', {}],
    ['with the engine alone', { V2_MONITORING_ENGINE: '1' }],
    ['with the incidents alone', { V2_INCIDENT_ALERTS: '1' }],
    ['in preview, for an account not listed', { ...PREVIEW, V2_SPRINT_PREVIEW_USERS: NOBODY }],
  ])('%s', async (_what, env) => {
    const { id } = await blockingCheck(orphans);
    w.env = env;
    // What it sends with no guard at all, for one more check with the same changes.
    expect(await oldAlert(id, { engineHas: undefined })).toEqual(SENT);
    const today = [w.mails.map((m) => [m.to, m.subject, m.text]), w.posts.map((p) => p.text)];
    const rows = await recorded();
    for (const t of ['alert_events', 'slack_sends', 'email_sends']) {
      await w.rows(`delete from public.${t}`);
    }
    told();
    expect(await oldAlert(id)).toEqual(SENT);
    expect([w.mails.map((m) => [m.to, m.subject, m.text]), w.posts.map((p) => p.text)]).toEqual(
      today,
    );
    expect(await recorded()).toEqual(rows);
    told();
    await play(finished(id));
    expect(told()).toEqual([]);
    expect(await incidents()).toEqual([]);
  });

  it('in preview, for a listed account, it is not', async () => {
    const { id } = await blockingCheck();
    w.env = { ...PREVIEW, V2_SPRINT_PREVIEW_USERS: w.userId };
    expect(await oldAlert(id)).toEqual(HELD);
  });

  it('while the incident page is not ready, which is how it ships: nobody is left untold', async () => {
    expect(INCIDENT_PAGE_READY).toBe(false);
    pageReady = INCIDENT_PAGE_READY;
    const { id } = await blockingCheck();
    await play(finished(id));
    // The incident is stored, and its message is held.
    expect(await incidents()).toHaveLength(1);
    expect(ran).toContain('incident.deliver');
    expect(told()).toEqual([]);
    expect(await oldAlert(id)).toEqual(SENT);
    expect(told()).toHaveLength(3);
  });

  it('for a site the engine does not look at, such as one of a Free account', async () => {
    const { id } = await blockingCheck();
    await w.tier('free');
    expect(await oldAlert(id)).toEqual(['email sent', 'slack suppressed slack_unavailable']);
  });
});

describe('an old recovery notice', () => {
  const recovery = () => ({ earlier: supabaseEarlierAlerts(w.sb) });

  it('is not sent for a crawler the engine has', async () => {
    // Told by the old alert before the switch went on.
    const { id } = await blockingCheck();
    w.env = {};
    expect(await oldAlert(id)).toEqual(SENT);
    told();
    const back = await check(
      { when: at(14), before: id, verdicts: { 'OAI-SearchBot': 'allowed' } },
      { ...blocked('OAI-SearchBot'), kind: 'resolved', severity: 'info' },
    );
    w.clock = at(14, 2);
    w.env = { ...ON };
    expect(await oldAlert(back.id, recovery())).toEqual(HELD);
    expect(told()).toEqual([]);
    // With the wiring off again it is sent as today.
    w.env = {};
    expect(await oldAlert(back.id, recovery())).toEqual(SENT);
    expect(told()).toHaveLength(3);
  });

  it('of a fix is not sent when its return made an incident, and is when nothing did', async () => {
    const fixId = randomUUID();
    const first = await check({ when: at(6) });
    await insertRow(w.db, 'site_fixes', ROWS.site_fixes(fixId, w.siteId, first.id, 1));
    const fix = { kind: 'opened', subject: 'structure', severity: 'warn', fix_id: fixId };
    const again = await check({ when: at(10), before: first.id }, fix);
    await w.rows(`delete from public.fix_events where fix_id = $1`, [fixId]);
    for (const [kind, hour, checkId] of [
      ['marked_done', 5, null],
      ['verified', 6, first.id],
      ['reopened', 10, again.id],
    ] as const) {
      await w.rows(
        `insert into public.fix_events (fix_id, at, kind, check_id) values ($1, $2, $3, $4)`,
        [fixId, new Date(at(hour)).toISOString(), kind, checkId],
      );
    }
    w.clock = at(10, 2);
    w.env = {};
    expect(await oldAlert(again.id)).toEqual(SENT);
    const back = await check(
      { when: at(14), before: again.id },
      { ...fix, kind: 'resolved', severity: 'info' },
    );
    told();
    w.env = { ...ON };
    // No incident answers for it, so nothing else would say that it is over.
    w.clock = at(14, 2);
    expect(await oldAlert(back.id, recovery())).toEqual(SENT);
    told();
    // The same with an incident stored for its return.
    await play(finished(again.id));
    expect((await incidents()).map((i) => i.cause_key)).toEqual([JSON.stringify(['fix', fixId])]);
    expect(await oldAlert(back.id, recovery())).toEqual(HELD);
    expect(told()).toEqual([]);
  });
});

describe('the end of a look', () => {
  it('names the day’s one daily look or robots.txt row of the site, and none of another’s', async () => {
    const { evaluate } = incidentSteps(wiring());
    const store = supabaseLookStore(w.sb);
    const day = '2026-12-01';
    expect(await evaluate({ siteId: w.siteId, look: 'daily', day })).toEqual({ skip: 'no_look' });
    const lookId = await store.openDaily(w.siteId, day, new Date(at(9)).toISOString());
    await store.settle(lookId, { outcome: 'unchanged' }, new Date(at(9, 5)).toISOString());
    const nothing = { opened: 0, confirming: 0, recovered: 0, deliver: [] };
    expect(await evaluate({ siteId: w.siteId, look: 'daily', day })).toEqual(nothing);
    expect(await evaluate({ siteId: w.siteId, look: 'pages', lookId })).toEqual(nothing);
    expect(await evaluate({ siteId: w.other.siteId, look: 'daily', day })).toEqual({
      skip: 'no_look',
    });
    const robots = { look: 'robots', hour: `${day}T09:00:00.000Z`, outcome: 'unchanged' } as const;
    expect(await evaluate({ siteId: w.siteId, ...robots })).toEqual({ skip: 'no_look' });
    w.env = {};
    expect(await evaluate({ siteId: w.siteId, look: 'daily', day })).toEqual({ skip: 'off' });
  });
});
