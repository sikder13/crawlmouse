/** Issue #663: reading a stored incident for its page, and the write's own checks. */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { postgrestOver, type Call } from '../../../__tests__/helpers/postgrest-pglite';
import { recordEvent } from '../record/record-event';
import { changeIncident, readIncidentForPage } from './incident-state';
import { supabaseLookStore } from './look-store';
import { connectedSwitches } from './test-support/incident-switches';
import {
  FIVE_PART,
  OPENED,
  incidentsWorld,
  type IncidentsWorld,
} from './test-support/incidents-world';

const NOW = new Date('2026-12-29T12:00:00.000Z');
const ON = { V2_MONITORING_ENGINE: '1', V2_INCIDENT_ALERTS: '1' };

let w: IncidentsWorld;
beforeAll(async () => {
  w = await incidentsWorld();
}, 300_000);
afterAll(async () => w.db.close());
beforeEach(() => w.tier('pro'));

const read = (id: string, userId = w.userId, env: Record<string, string> = ON, log?: Call[][]) =>
  readIncidentForPage(
    {
      session: postgrestOver(w.db, { as: { userId }, log }),
      admin: postgrestOver(w.db, { log }),
      switches: connectedSwitches(env),
      now: NOW,
    },
    userId,
    id,
  );

describe('readIncidentForPage', () => {
  it('gives the incident, its five parts and its own events, and writes nothing', async () => {
    const id = await w.open({ cause_key: 'read' });
    const lookId = await supabaseLookStore(w.sb).openManual(w.siteId, NOW.toISOString());
    for (const where of ['/robots.txt', '/other'])
      await recordEvent(w.sb, {
        siteId: w.siteId,
        lookId,
        source: 'hourly_robots_read',
        detectedAt: NOW.toISOString(),
        subject: 'crawler_access',
        summary: 'GPTBot is now blocked',
        where,
        pagesAffected: 1,
        ua: 'GPTBot',
        cause: null,
      });
    await w.rows(`update public.changes set incident_id = $1 where "where" = '/robots.txt'`, [id]);

    const log: Call[][] = [];
    const r = await read(id, w.userId, ON, log);
    expect(r).toMatchObject({
      incident: { id, level: 'urgent', opened_at: OPENED, closed_at: null, five_part: FIVE_PART },
      site: { id: w.siteId, accountId: w.accountId, host: 'shop.lab.crawlmouse.com' },
    });
    expect(r!.events.map((e) => [e.where, e.incident_id])).toEqual([['/robots.txt', id]]);
    const writes = ['insert', 'update', 'upsert', 'delete'];
    expect(log.flat().filter((c) => writes.includes(c[0]))).toEqual([]);
    expect(log.length).toBeGreaterThan(3);
  });

  it('gives an incident whose urgent message the day’s cap suppressed', async () => {
    const id = await w.open();
    await w.rows(
      `insert into public.incident_deliveries (incident_id, site_id, account_id, idempotency_key,
         message_kind, level, channel, destination_hash, status, reason)
       values ($1, $2, $3, $4, 'opened', 'urgent', 'email', repeat('b', 64), 'suppressed', 'daily_cap')`,
      [id, w.siteId, w.accountId, `opened:${id}`],
    );
    expect((await read(id))?.incident.id).toBe(id);
  });

  it('gives an incident with no five parts stored, and one already closed', async () => {
    const bare = await w.open({ five_part: null });
    expect((await read(bare))?.incident.five_part).toBeNull();
    const end = { closed_at: '2026-12-29T09:00:00.000Z', close_reason: 'recovered' };
    expect((await read(await w.open(end)))?.incident).toMatchObject(end);
  });

  it('is scoped to the account and to the seat’s sites', async () => {
    const id = await w.open();
    const elsewhere = await w.addSite(w.accountId, 'docs.lab.crawlmouse.com');
    const inside = await w.seat('developer', [w.siteId]);
    const outside = await w.seat('developer', [elsewhere]);
    const theirs = await w.stranger('theirs.lab.crawlmouse.com');
    expect((await read(id, inside.userId))?.incident.id).toBe(id);
    expect(await read(id, outside.userId)).toBeNull();
    expect(await read(id, theirs.userId)).toBeNull();
    expect(await read(randomUUID())).toBeNull();
    expect(await read('not-an-id')).toBeNull();
  });

  it('is null while either switch is off, or in preview for a person not listed', async () => {
    const id = await w.open();
    expect(await read(id, w.userId, { V2_MONITORING_ENGINE: '1' })).toBeNull();
    expect(await read(id, w.userId, { V2_INCIDENT_ALERTS: '1' })).toBeNull();
    const preview = { V2_MONITORING_ENGINE: '1', V2_INCIDENT_ALERTS: 'preview' };
    const listed = (users: string) =>
      read(id, w.userId, { ...preview, V2_SPRINT_PREVIEW_USERS: users });
    expect(await listed(randomUUID())).toBeNull();
    expect((await listed(w.userId))?.incident.id).toBe(id);
  });
});

describe('changeIncident', () => {
  const change = (id: string, over: object = {}) =>
    changeIncident(w.sb, connectedSwitches(ON), {
      id,
      siteId: w.siteId,
      accountId: w.accountId,
      userId: w.userId,
      action: 'accept',
      note: null,
      now: NOW,
      ...over,
    });

  it('writes nothing when the site is not the account’s, whoever calls it', async () => {
    const id = await w.open();
    const theirs = await w.stranger('moved.lab.crawlmouse.com');
    const before = await w.incident(id);
    const refused = { kind: 'not_found' };
    expect(await change(id, { accountId: theirs.accountId, userId: theirs.userId })).toEqual(
      refused,
    );
    expect(await change(id, { siteId: theirs.siteId })).toEqual(refused);
    expect(await w.incident(id)).toEqual(before);
  });

  it('answers with what a later read gives', async () => {
    const id = await w.open();
    const done = await change(id, { note: 'planned' });
    expect(done).toMatchObject({ kind: 'ok', changed: true });
    expect((await read(id))?.incident).toEqual((done as { incident: object }).incident);
    expect(await change(id)).toMatchObject({ kind: 'ok', changed: false });
    expect(await change(id, { action: 'acknowledge' })).toMatchObject({ kind: 'closed' });
  });
});
