/**
 * Issue #697, end to end over a lab site's data: the real hourly read, the real engine and its confirm
 * read, then the delivery. The site's robots.txt is a local answer, and mail and Slack are local too.
 */
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import type { safeFetch } from '@crawlmouse/engine/v2/pipeline';
import { readEvents } from '../record/read-events';
import { recordEvent } from '../record/record-event';
import { incidentDeps, incidentWork, type ConfirmRequested } from './incident-functions';
import { incidentStore } from './incidents-store';
import { supabaseLookStore } from './look-store';
import { engineOn, pagesDeps, robotsDeps } from './look-wiring';
import { robotsWork } from './robots-functions';
import { supabaseSentinelStore } from './sentinel-store';
import {
  deliveryWorld,
  MANAGER,
  ON,
  OWNER,
  type DeliveryWorld,
} from './test-support/delivery-world';
import { HOST } from './test-support/looks-world';

const OPEN = 'User-agent: *\nDisallow: /cart\n';
const BLOCKED = `${OPEN}\nUser-agent: Googlebot\nDisallow: /\n`;

let w: DeliveryWorld;
let body: string;
let events: ConfirmRequested[];
beforeAll(async () => {
  w = await deliveryWorld();
}, 120_000);
beforeEach(async () => {
  await w.fresh();
  body = OPEN;
  events = [];
});
afterAll(async () => {
  await w?.db.close();
});

const fetch = (async () => ({ status: 200, body })) as unknown as typeof safeFetch;
const engine = () =>
  incidentWork({
    ...incidentDeps(ON, w.sb, { engineOn, robotsDeps, pagesDeps }),
    paused: () => false,
    now: () => w.clock,
    fetch,
    global: async () => true,
    send: async (e) => void events.push(e),
  });
const incidents = async () => {
  const store = incidentStore({ env: ON, engineOn }, w.sb, w.accountId);
  return (await store.incidents({ siteIds: [w.siteId] })).incidents;
};

/** One hour of 1 December: the read, the engine over it, and the confirm read when one is due. */
async function hour(n: number) {
  const start = Date.parse('2026-12-01T00:00:00.000Z') + n * 3_600_000;
  w.clock = start + 37 * 60_000;
  const read = await robotsWork({
    on: async () => true,
    paused: () => false,
    now: () => w.clock,
    sites: supabaseSentinelStore(w.sb),
    looks: supabaseLookStore(w.sb),
    global: async () => true,
    record: (e) => recordEvent(w.sb, e),
    fetch,
    send: async () => undefined,
  }).robotsRead(w.siteId, new Date(start).toISOString());
  if ('skip' in read) throw new Error(read.skip);
  const lookId = (await w.looks('hourly_robots_day')).at(-1)!.id as string;
  await engine().evaluate({ siteId: w.siteId, lookId, outcome: read.outcome as 'changed' });
  for (const event of events.splice(0)) {
    w.clock = event.ts;
    await engine().confirm(event.data);
  }
}

it('shop.lab.crawlmouse.com blocks Googlebot, its people are told, and told again when it ends', async () => {
  expect(HOST).toBe('shop.lab.crawlmouse.com');
  await hour(9);
  body = BLOCKED;
  await hour(10);
  const [incident, ...more] = await incidents();
  expect(more).toEqual([]);
  expect(await w.deliver(incident!.id)).toMatchObject({ sent: 3 });
  // Still blocked an hour later: the same incident, and nothing more to say.
  await hour(11);
  expect(await w.deliver(incident!.id)).toMatchObject({ sent: 0 });
  body = OPEN;
  await hour(12);
  expect(await w.deliver(incident!.id)).toMatchObject({ sent: 3 });

  expect(w.mails.map((m) => [m.to, m.subject]).sort()).toEqual([
    [MANAGER, `Googlebot is allowed again on ${HOST}, after 1 h 58 min`],
    [MANAGER, `Urgent: Googlebot is blocked on ${HOST}`],
    [OWNER, `Googlebot is allowed again on ${HOST}, after 1 h 58 min`],
    [OWNER, `Urgent: Googlebot is blocked on ${HOST}`],
  ]);
  const page = `https://crawlmouse.com/alerts/${incident!.id}`;
  expect(w.posts.map((p) => p.text.split('\n'))).toEqual([
    [
      `Crawlmouse: Urgent on ${HOST}`,
      'A second read confirmed this on Tue 1 Dec at 10:39 UTC.',
      'What we know',
      '• What changed: Googlebot is blocked by robots.txt',
      '• Where: /',
      '• Likely cause: robots.txt now says "Disallow: /" for Googlebot',
      '• One next step: Remove the robots.txt rule that disallows Googlebot',
      '• What we tested: robots.txt, for Googlebot on /, twice, two minutes apart',
      '• How it was seen: Hourly robots.txt read',
      `Open the incident: ${page}`,
      `I’m on it: ${page}?confirm=acknowledge`,
      `This is intended: ${page}?confirm=intended`,
    ],
    expect.arrayContaining([
      `Crawlmouse: Recovered on ${HOST}`,
      'It lasted 1 h 58 min, from Tue 1 Dec at 10:39 UTC to Tue 1 Dec at 12:37 UTC.',
      `Open the incident: ${page}`,
    ]),
  ]);
});

it('X6: robots.txt flips every hour for 24 hours, and the messages stay within the cap', async () => {
  await w.rows(`update public.seats set alert_channels = '{}' where id = $1`, [w.managerSeat]);
  for (let n = 0; n < 24; n++) {
    body = n % 2 === 0 ? OPEN : BLOCKED;
    await hour(n);
    // Every incident so far, twice over and at once: only a state not yet told may send.
    const ids = (await incidents()).map((i) => i.id);
    await Promise.all([...ids, ...ids].map((id) => w.deliver(id)));
  }
  const all = await incidents();
  // One cause, blocked twelve times and let back in eleven.
  expect(all).toHaveLength(12);
  expect(new Set(all.map((i) => i.cause_key)).size).toBe(1);
  expect(all.filter((i) => i.close_reason === 'recovered')).toHaveLength(11);

  const said = (text: string) => w.posts.filter((p) => p.text.startsWith(`Crawlmouse: ${text}`));
  expect([said('Urgent').length, said('Recovered').length]).toEqual([3, 3]);
  expect(w.mails.map((m) => m.subject).sort()).toEqual([
    ...Array(3).fill(`Googlebot is allowed again on ${HOST}, after 58 min`),
    ...Array(3).fill(`Urgent: Googlebot is blocked on ${HOST}`),
  ]);
  expect(new Set(w.posts.map((p) => p.text)).size).toBe(6);
  expect(new Set(w.mails.map((m) => m.idempotencyKey)).size).toBe(6);

  // Told or not, each is on the incident list (above), and each flip is on the Timeline.
  const held = await w.rows(
    `select distinct incident_id from public.incident_deliveries
      where status = 'suppressed' and reason = 'daily_cap'`,
  );
  expect(held).toHaveLength(9);
  expect(await readEvents(w.sb, w.siteId, new Date(w.clock))).toHaveLength(23);
}, 60_000);
