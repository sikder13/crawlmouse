/**
 * Issue #662, end to end over a lab site's data: the hourly read finds GPTBot blocked in robots.txt, the
 * confirm read opens the incident, the message to each channel is claimed and settled as its sender
 * would, the owner says "I'm on it", the rule goes, and the recovery is planned for who was told. The
 * site's robots.txt is a local answer and nothing is sent.
 */
import { afterAll, beforeAll, expect, it } from 'vitest';
import type { safeFetch } from '@crawlmouse/engine/v2/pipeline';
import { supabaseDeliveryRows } from '../record/delivery-rows';
import { readDeliveries } from '../record/read-deliveries';
import { readEvents } from '../record/read-events';
import { recordEvent } from '../record/record-event';
import { recordSighting } from './confirm-read';
import { planOpened, planRecovered } from './delivery-rules';
import { buildFiveParts } from './five-parts';
import { sourceOf } from './incident-engine';
import { incidentStore } from './incidents-store';
import { supabaseLookStore } from './look-store';
import { engineOn } from './look-wiring';
import { robotsWork } from './robots-functions';
import { supabaseSentinelStore } from './sentinel-store';
import { incidentsWorld, type IncidentsWorld } from './test-support/incidents-world';

let w: IncidentsWorld;
beforeAll(async () => {
  w = await incidentsWorld();
}, 120_000);
afterAll(async () => {
  await w?.db.close();
});

const OPEN = 'User-agent: *\nDisallow: /cart\n';
const BLOCKED = `${OPEN}\nUser-agent: GPTBot\nDisallow: /\n`;

it('a lab site blocks GPTBot, its owner is told once a channel, and it recovers', async () => {
  const env = {
    V2_MONITORING_ENGINE: 'preview',
    V2_INCIDENT_ALERTS: 'preview',
    V2_SPRINT_PREVIEW_USERS: w.userId,
  };
  let body = OPEN;
  let clock = 0;
  const looks = robotsWork({
    on: (accountId) => engineOn(env, w.sb, accountId),
    paused: () => false,
    now: () => clock,
    sites: supabaseSentinelStore(w.sb),
    looks: supabaseLookStore(w.sb),
    global: async () => true,
    record: (e) => recordEvent(w.sb, e),
    fetch: (async () => ({ status: 200, body })) as unknown as typeof safeFetch,
    send: async () => undefined,
  });
  const readAt = (hour: string) => {
    clock = Date.parse(hour);
    return looks.robotsRead(w.siteId, hour);
  };
  await readAt('2026-12-01T10:00:00.000Z');
  body = BLOCKED;
  expect(await readAt('2026-12-01T11:00:00.000Z')).toEqual({ outcome: 'changed', changes: 1 });

  // The change, as its event says it, becomes a sighting.
  const [event] = await readEvents(w.sb, w.siteId, new Date('2026-12-01T12:00:00.000Z'));
  const cause = {
    site_id: w.siteId,
    cause_key: `${event!.subject}:${event!.ua}`,
    level: 'urgent' as const,
  };
  const parts = buildFiveParts({
    what_changed: event!.summary,
    where: event!.where,
    likely_cause: 'A rule was added to robots.txt',
    next_step: 'Remove the rule for GPTBot',
    what_tested: 'robots.txt, read twice',
  });
  const store = incidentStore({ env, engineOn }, w.sb, w.accountId);
  const seenAt = '2026-12-01T11:00:00.000Z';
  expect(await store.sighted(cause, seenAt, parts)).toEqual({ step: 'confirm' });
  const confirmAt = '2026-12-01T11:02:00.000Z';
  const confirmed = await store.confirmed(
    recordSighting(cause, '/robots.txt', seenAt),
    { at: confirmAt, timed_out: false, status: 200, sees_condition: true },
    parts,
    sourceOf(event!, null),
  );
  if (confirmed.outcome !== 'confirmed' || confirmed.answer.step !== 'open') {
    throw new Error('the confirm read opened no incident');
  }
  const { id } = confirmed.answer.incident;

  // One message a channel: the email is sent, and the webhook fails for good.
  const channels = [
    { channel: 'email', destination_hash: 'a'.repeat(64), destination_label: 'o…@example.test' },
    { channel: 'webhook', destination_hash: 'b'.repeat(64), destination_label: 'example.test' },
  ] as const;
  const plans = planOpened(confirmed.answer, w.accountId, channels, confirmAt);
  expect(plans).toHaveLength(2);
  for (const plan of plans) {
    await store.addDelivery(plan, { status: 'pending' }, confirmAt);
    const claim = await store.claim(plan.idempotency_key, confirmAt);
    if (claim.step !== 'changed') throw new Error('not claimed');
    expect((await store.claim(plan.idempotency_key, confirmAt)).step).toBe('unchanged');
    await store.settle(
      claim.delivery,
      plan.channel === 'email' ? { status: 'sent' } : { status: 'failed', reason: 'http_410' },
      confirmAt,
    );
  }

  const ackAt = '2026-12-01T11:10:00.000Z';
  await store.acknowledge(id, { seatId: w.seatId, at: ackAt, note: 'Looking' });
  expect(await store.sighted(cause, '2026-12-01T12:00:00.000Z', parts)).toMatchObject({
    step: 'still_open',
  });

  body = OPEN;
  const recoveredAt = '2026-12-01T13:00:00.000Z';
  expect(await readAt(recoveredAt)).toEqual({ outcome: 'changed', changes: 1 });
  expect((await store.recover(id, recoveredAt)).step).toBe('changed');

  const { incidents, next } = await store.incidents({ siteIds: [w.siteId] });
  expect(next).toBeNull();
  expect(incidents).toEqual([
    {
      ...cause,
      id,
      opened_at: confirmAt,
      last_seen_at: '2026-12-01T12:00:00.000Z',
      closed_at: recoveredAt,
      close_reason: 'recovered',
      acknowledged_by: w.seatId,
      acknowledged_at: ackAt,
      acknowledged_note: 'Looking',
      accepted_by: null,
      accepted_at: null,
      accepted_note: null,
      five_part: parts,
      seen_source: 'hourly_robots_read',
    },
  ]);
  const told = await readDeliveries(supabaseDeliveryRows({ env, engineOn }, w.sb, w.accountId), {
    siteId: w.siteId,
    incidentId: id,
  });
  expect(told.map((d) => [d.channel, d.status]).sort()).toEqual([
    ['email', 'sent'],
    ['webhook', 'failed'],
  ]);
  // The recovery goes to the one destination that was told.
  const recovery = planRecovered(incidents[0]!, w.accountId, told, recoveredAt);
  expect(recovery.map((p) => p.channel)).toEqual(['email']);
  expect((await store.addDelivery(recovery[0]!, { status: 'pending' }, recoveredAt)).step).toBe(
    'changed',
  );
  // The events are the looks' own: both robots.txt changes, and none for the incident.
  expect(await w.changes()).toHaveLength(2);
});
