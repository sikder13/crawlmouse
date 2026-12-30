/**
 * Issue #662: the incident and delivery store against a PostgREST stand-in over PGlite with the incident
 * tables (test-support/incidents-world.ts). PGlite has one connection, so a race is two calls whose
 * requests interleave: with Promise.all, or by a write made between two requests (`racing`).
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Call } from '../../../__tests__/helpers/postgrest-pglite';
import { supabaseDeliveryRows } from '../record/delivery-rows';
import { DeliverySchema, readDeliveries, type Delivery } from '../record/read-deliveries';
import { recordSighting } from './confirm-read';
import { planDigest, planOpened, planTest, type PlannedDelivery } from './delivery-rules';
import { SEEN_SOURCES, type FiveParts, type SeenSource } from './five-parts';
import type { Cause, Level } from './incidents';
import {
  incidentsOn,
  incidentStore,
  type IncidentStore,
  type StoredIncident,
} from './incidents-store';
import { engineOn } from './look-wiring';
import { incidentsWorld, type IncidentsWorld } from './test-support/incidents-world';

const ON = { V2_MONITORING_ENGINE: '1', V2_INCIDENT_ALERTS: '1' };
const gate = (env: Record<string, string | undefined>) => ({ env, engineOn });
const NOBODY = '00000000-0000-4000-8000-000000000001';

const T0 = Date.parse('2026-12-01T10:00:00.000Z');
/** Minutes after ten. */
const at = (minutes: number) => new Date(T0 + minutes * 60_000).toISOString();

const PARTS: FiveParts = {
  what_changed: 'GPTBot is blocked',
  where: '/robots.txt',
  likely_cause: 'A rule was added',
  next_step: 'Remove the rule',
  what_tested: 'robots.txt, twice',
};

let w: IncidentsWorld;
let store: IncidentStore;
beforeAll(async () => {
  w = await incidentsWorld();
  store = incidentStore(gate(ON), w.sb, w.accountId);
}, 120_000);
beforeEach(() => w.reset());
afterAll(async () => {
  await w?.db.close();
});

const cause = (over: Partial<Cause> = {}): Cause => ({
  site_id: w.siteId,
  cause_key: 'robots:GPTBot',
  level: 'worth_knowing',
  ...over,
});
const incidentRows = () => w.rows(`select * from public.incidents order by opened_at, id`);
const deliveryRows = () => w.rows(`select * from public.incident_deliveries order by created_at`);
const nothingStored = async () => {
  expect(await incidentRows()).toEqual([]);
  expect(await deliveryRows()).toEqual([]);
};

/** Opens an incident: an urgent one by its confirm read, as only that opens one. */
async function open(over: Partial<Cause> = {}, minutes = 0): Promise<StoredIncident> {
  const c = cause(over);
  if (c.level === 'urgent') {
    const read = { at: at(minutes), timed_out: false, status: 200, sees_condition: true };
    const got = await store.confirmed(recordSighting(c, '/', at(minutes - 2)), read, PARTS);
    if (got.outcome !== 'confirmed' || got.answer.step !== 'open') throw new Error('not opened');
    return (await store.incident(got.answer.incident.id))!;
  }
  const got = await store.sighted(c, at(minutes), PARTS);
  if (got.step !== 'open') throw new Error(`not opened: ${got.step}`);
  return (await store.incident(got.incident.id))!;
}

const email = (n = 1) => ({
  channel: 'email' as const,
  destination_hash: String(n % 10).repeat(64),
  destination_label: 'o…@example.com',
});
const planned = (incident: StoredIncident, n = 1): PlannedDelivery =>
  planOpened({ step: 'open', incident }, w.accountId, [email(n)], incident.opened_at)[0]!;
/** A stored pending delivery of a new urgent incident. */
async function pending(): Promise<Delivery> {
  const got = await store.addDelivery(
    planned(await open({ level: 'urgent' })),
    { status: 'pending' },
    at(0),
  );
  if (got.step !== 'changed') throw new Error(got.step);
  return got.delivery;
}
const deliveryOf = (got: { step: string; delivery?: Delivery }): Delivery => got.delivery!;

/** The store over a client that runs `write` once, ahead of the first request `when` picks. */
function racing(when: (request: readonly Call[]) => boolean, write: () => Promise<unknown>) {
  let done = false;
  const sb = w.client({
    before: async (request) => {
      if (done || !when(request)) return;
      done = true;
      await write();
    },
  });
  return incidentStore(gate(ON), sb, w.accountId);
}
const writes = (table: string, method: string) => (request: readonly Call[]) =>
  request[0]![1] === table && request.some(([m]) => m === method);

describe('the two switches', () => {
  /** Every write of the store, on rows that are there. */
  async function everyWrite(s: IncidentStore, incident: StoredIncident, d: Delivery) {
    const act = { seatId: w.seatId, at: at(9) };
    const urgent = cause({ level: 'urgent', cause_key: 'new:urgent' });
    const read = { at: at(9), timed_out: false, status: 200, sees_condition: true };
    return [
      await s.sighted(cause({ cause_key: 'new' }), at(9), PARTS),
      await s.sighted(incident, at(9), PARTS),
      { step: (await s.confirmed(recordSighting(urgent, '/', at(0)), read, PARTS)).outcome },
      await s.acknowledge(incident.id, act),
      await s.accept(incident.id, act),
      await s.recover(incident.id, at(9)),
      await s.supersede(incident.id, at(9)),
      await s.addDelivery(planned(incident, 2), { status: 'pending' }, at(9)),
      await s.claim(d.idempotency_key, at(9)),
      await s.settle({ id: d.id, attempts: 1 }, { status: 'sent' }, at(9)),
      await s.bounce(d.id, at(9)),
    ].map((r) => r.step);
  }

  it.each<[string, Record<string, string>]>([
    ['neither set', {}],
    ['only V2_MONITORING_ENGINE', { V2_MONITORING_ENGINE: '1' }],
    ['only V2_INCIDENT_ALERTS', { V2_INCIDENT_ALERTS: '1' }],
    ['V2_INCIDENT_ALERTS at another value', { ...ON, V2_INCIDENT_ALERTS: 'true' }],
  ])('write nothing and read nothing with %s', async (_what, env) => {
    const incident = await open({ level: 'urgent' });
    const { delivery: d } = (await store.addDelivery(
      planned(incident),
      { status: 'pending' },
      at(0),
    )) as { delivery: Delivery };
    const before = [await incidentRows(), await deliveryRows()];
    const off = incidentStore(gate(env), w.sb, w.accountId);
    expect(new Set(await everyWrite(off, incident, d))).toEqual(new Set(['off']));
    expect([await incidentRows(), await deliveryRows()]).toEqual(before);
    expect(await off.incident(incident.id)).toBeNull();
    expect(await off.incidents()).toEqual({ incidents: [], next: null });
    const rows = supabaseDeliveryRows(gate(env), w.sb, w.accountId);
    expect(await readDeliveries(rows, { siteId: w.siteId })).toEqual([]);
  });

  it('decide for each account, each switch by itself', async () => {
    const values = [undefined, '1', 'preview', 'yes'];
    for (const engine of values) {
      for (const alerts of values) {
        const env = {
          V2_MONITORING_ENGINE: engine,
          V2_INCIDENT_ALERTS: alerts,
          V2_SPRINT_PREVIEW_USERS: w.userId,
        };
        const said = `engine ${engine}, alerts ${alerts}`;
        const known = [engine, alerts].every((v) => v === '1' || v === 'preview');
        const everyone = engine === '1' && alerts === '1';
        expect(await incidentsOn(gate(env), w.sb, w.accountId), said).toBe(known);
        expect(await incidentsOn(gate(env), w.sb, w.other.accountId), said).toBe(everyone);
      }
    }
  });

  it('match a preview user by id and never by email', async () => {
    const preview = (users: string) => ({
      V2_MONITORING_ENGINE: 'preview',
      V2_INCIDENT_ALERTS: 'preview',
      V2_SPRINT_PREVIEW_USERS: users,
    });
    const on = (users: string, accountId = w.accountId) =>
      incidentsOn(gate(preview(users)), w.sb, accountId);
    expect(await on(`${NOBODY}, ${w.userId}`)).toBe(true);
    // An address is no user id: the seat read refuses it, so it turns nothing on.
    await expect(on('owner@example.test')).rejects.toThrow('22P02');
    // The other account's seat carries the named user's address and another user's id.
    await w.rows(
      `update public.seats set invited_email = 'owner@example.test' where account_id = $1`,
      [w.other.accountId],
    );
    expect(await on(w.userId, w.other.accountId)).toBe(false);
    await w.rows(`update public.seats set status = 'removed', removed_at = now()`);
    expect(await on(w.userId)).toBe(false);
  });

  it('are asked again before the write', async () => {
    const env: Record<string, string> = { ...ON };
    const sb = w.client({
      before: async (request) => {
        if (request[0]![1] === 'incidents') delete env.V2_INCIDENT_ALERTS;
      },
    });
    expect(await incidentStore(gate(env), sb, w.accountId).sighted(cause(), at(0), PARTS)).toEqual({
      step: 'off',
    });
    await nothingStored();
  });
});

describe('a sighting', () => {
  it('opens an incident with its five parts, and reads it back in UTC with a trailing Z', async () => {
    const opened = await open();
    expect(opened).toEqual({
      id: opened.id,
      ...cause(),
      opened_at: at(0),
      last_seen_at: at(0),
      closed_at: null,
      close_reason: null,
      acknowledged_by: null,
      acknowledged_at: null,
      acknowledged_note: null,
      accepted_by: null,
      accepted_at: null,
      accepted_note: null,
      five_part: PARTS,
      seen_source: null,
    });
    expect(opened.opened_at).toMatch(/Z$/);
    // No event is written for it: `recordEvent` has none that names an incident.
    expect(await w.changes()).toEqual([]);
  });

  it('seen again moves last_seen_at only, and never back', async () => {
    await open();
    const [before] = await incidentRows();
    const again = await store.sighted(cause({ level: 'for_the_record' }), at(5), null);
    expect(again).toMatchObject({ step: 'still_open', incident: { last_seen_at: at(5) } });
    expect(await incidentRows()).toEqual([{ ...before, last_seen_at: new Date(at(5)) }]);
    await store.sighted(cause(), at(3), null);
    expect(await incidentRows()).toEqual([{ ...before, last_seen_at: new Date(at(5)) }]);
  });

  it('of an urgent cause stores nothing until its confirm read sees it again', async () => {
    const urgent = cause({ level: 'urgent' });
    expect(await store.sighted(urgent, at(0), PARTS)).toEqual({ step: 'confirm' });
    const sighting = recordSighting(urgent, '/', at(0));
    const read = { at: at(2), timed_out: false, status: 200, sees_condition: true };
    const not = async (over: Partial<typeof read>) =>
      (await store.confirmed(sighting, { ...read, ...over }, PARTS)).outcome;
    expect(await not({ at: at(1) })).toBe('too_early');
    expect(await not({ status: 503 })).toBe('failed_look');
    expect(await not({ sees_condition: false })).toBe('not_confirmed');
    await nothingStored();
    expect(await store.confirmed(sighting, read, PARTS)).toMatchObject({
      outcome: 'confirmed',
      answer: { step: 'open', incident: { level: 'urgent', opened_at: at(2) } },
    });
    expect(await incidentRows()).toHaveLength(1);
  });

  it('refuses parts of another shape before it stores', async () => {
    const four = { ...PARTS, where: undefined } as unknown as FiveParts;
    await expect(store.sighted(cause(), at(0), four)).rejects.toThrow();
    await nothingStored();
  });

  it('leaves one open incident when many open at once', async () => {
    const got = await Promise.all(
      Array.from({ length: 6 }, (_, n) => store.sighted(cause(), at(n), PARTS)),
    );
    expect(got.filter((g) => g.step === 'open')).toHaveLength(1);
    expect(got.filter((g) => g.step === 'still_open')).toHaveLength(5);
    expect(await incidentRows()).toMatchObject([
      { closed_at: null, last_seen_at: new Date(at(5)) },
    ]);
  });

  it('that loses the insert to another sees that one', async () => {
    const late = racing(writes('incidents', 'insert'), () => open());
    expect(await late.sighted(cause(), at(1), PARTS)).toMatchObject({
      step: 'still_open',
      incident: { opened_at: at(0), last_seen_at: at(1) },
    });
    expect(await incidentRows()).toHaveLength(1);
  });

  it('opens nothing for a cause accepted between its read and its insert', async () => {
    const late = racing(writes('incidents', 'insert'), async () => {
      await store.accept((await open()).id, { seatId: w.seatId, at: at(1) });
    });
    expect(await late.sighted(cause(), at(2), PARTS)).toEqual({ step: 'accepted' });
    expect(await incidentRows()).toMatchObject([{ close_reason: 'accepted' }]);
  });

  it('does not touch an incident accepted between its read and its update', async () => {
    const { id } = await open();
    const late = racing(writes('incidents', 'update'), () =>
      store.accept(id, { seatId: w.seatId, at: at(1) }),
    );
    expect(await late.sighted(cause(), at(2), PARTS)).toEqual({ step: 'accepted' });
    expect(await incidentRows()).toMatchObject([
      { close_reason: 'accepted', last_seen_at: new Date(at(0)) },
    ]);
  });
});

describe('a transition', () => {
  it('acknowledges once, with the seat, the time and the note', async () => {
    const { id } = await open();
    const act = { seatId: w.seatId, at: at(1), note: '  On it  ' };
    const set = { acknowledged_by: w.seatId, acknowledged_at: at(1), acknowledged_note: 'On it' };
    expect(await store.acknowledge(id, act)).toMatchObject({ step: 'changed', incident: set });
    expect(await store.incident(id)).toMatchObject({ ...set, closed_at: null });
    expect(await store.acknowledge(id, { seatId: w.seatId, at: at(2) })).toMatchObject({
      step: 'unchanged',
      incident: set,
    });
    // Still open, so the cause seen again opens no second one.
    expect(await store.sighted(cause(), at(3), null)).toMatchObject({ step: 'still_open' });
  });

  it('accepts, and the cause does not open again until it is another cause', async () => {
    const { id } = await open();
    const act = { seatId: w.seatId, at: at(1), note: 'We block it' };
    expect(await store.accept(id, act)).toMatchObject({ step: 'changed' });
    expect(await store.incident(id)).toMatchObject({
      closed_at: at(1),
      close_reason: 'accepted',
      accepted_by: w.seatId,
      accepted_at: at(1),
      accepted_note: 'We block it',
      acknowledged_by: null,
    });
    expect(await store.sighted(cause(), at(2), PARTS)).toEqual({ step: 'accepted' });
    expect(await incidentRows()).toHaveLength(1);
    const changed = cause({ cause_key: 'robots:GPTBot,ClaudeBot' });
    expect(await store.sighted(changed, at(3), PARTS)).toMatchObject({ step: 'open' });
  });

  it.each(['recover', 'supersede'] as const)('%ss, and the cause may open again', async (how) => {
    const { id } = await open();
    await store.acknowledge(id, { seatId: w.seatId, at: at(1) });
    expect(await store[how](id, at(2))).toMatchObject({ step: 'changed' });
    expect(await store.incident(id)).toMatchObject({
      closed_at: at(2),
      close_reason: how === 'recover' ? 'recovered' : 'superseded',
      acknowledged_by: w.seatId,
      accepted_by: null,
    });
    expect(await store.sighted(cause(), at(3), PARTS)).toMatchObject({ step: 'open' });
    expect(await incidentRows()).toHaveLength(2);
  });

  it('leaves a closed incident as it is', async () => {
    const { id } = await open();
    await store.recover(id, at(1));
    const before = await incidentRows();
    const act = { seatId: w.seatId, at: at(2) };
    for (const got of [
      await store.acknowledge(id, act),
      await store.accept(id, act),
      await store.recover(id, at(2)),
      await store.supersede(id, at(2)),
    ]) {
      expect(got).toMatchObject({ step: 'unchanged', incident: { close_reason: 'recovered' } });
    }
    expect(await incidentRows()).toEqual(before);
  });

  it('that finds the incident closed since its read overwrites nothing', async () => {
    for (const late of ['acknowledge', 'accept', 'recover', 'supersede'] as const) {
      const { id } = await open({ cause_key: late });
      const s = racing(writes('incidents', 'update'), () => store.recover(id, at(1)));
      const got =
        late === 'acknowledge' || late === 'accept'
          ? await s[late](id, { seatId: w.seatId, at: at(2) })
          : await s[late](id, at(2));
      expect(got, late).toMatchObject({ step: 'unchanged' });
      expect(await store.incident(id), late).toMatchObject({
        closed_at: at(1),
        close_reason: 'recovered',
        acknowledged_by: null,
        accepted_by: null,
      });
    }
  });

  it('keeps the first of two acknowledgements that race', async () => {
    const { id } = await open();
    const act = (minutes: number) => ({ seatId: w.seatId, at: at(minutes) });
    const late = racing(writes('incidents', 'update'), () => store.acknowledge(id, act(1)));
    expect(await late.acknowledge(id, act(2))).toMatchObject({
      step: 'unchanged',
      incident: { acknowledged_at: at(1) },
    });
  });

  it("is refused to a seat that is not the account's, or is not active", async () => {
    const { id } = await open();
    const by = (seatId: string) => ({ seatId, at: at(1) });
    expect(await store.acknowledge(id, by(w.other.seatId))).toEqual({ step: 'not_seated' });
    expect(await store.accept(id, by(w.other.seatId))).toEqual({ step: 'not_seated' });
    await w.rows(`update public.seats set status = 'removed', removed_at = now()`);
    expect(await store.accept(id, by(w.seatId))).toEqual({ step: 'not_seated' });
    expect(await store.incident(id)).toMatchObject({ acknowledged_at: null, closed_at: null });
  });

  it('refuses a note over 500 characters, and stores a blank one as none', async () => {
    const { id } = await open();
    const act = (note: string) => ({ seatId: w.seatId, at: at(1), note });
    expect(() => store.acknowledge(id, act('x'.repeat(501)))).toThrow(RangeError);
    await store.acknowledge(id, act('  '));
    await store.accept(id, act('x'.repeat(500)));
    expect(await store.incident(id)).toMatchObject({
      acknowledged_note: null,
      accepted_note: 'x'.repeat(500),
    });
  });
});

describe('how an incident was first seen (issue #705)', () => {
  const stored = async (id: string) => (await store.incident(id))!.seen_source;
  /** Opens one of a level, seen by a source. */
  async function seenBy(source: SeenSource | null, level: Level = 'worth_knowing') {
    const c = cause({ level, cause_key: `${level} ${source}` });
    const read = { at: at(2), timed_out: false, status: 200, sees_condition: true };
    if (level === 'urgent') {
      await store.confirmed(recordSighting(c, '/', at(0)), read, PARTS, source);
    } else await store.sighted(c, at(2), PARTS, source);
    const { incidents } = await store.incidents();
    return { c, id: incidents.find((i) => i.cause_key === c.cause_key)!.id };
  }

  it('is each value the column takes, or null, and is in the insert that opens it', async () => {
    const log: Call[][] = [];
    const s = incidentStore(gate(ON), w.client({ log }), w.accountId);
    for (const source of [...SEEN_SOURCES, null]) {
      const got = await s.sighted(cause({ cause_key: `from ${source}` }), at(0), PARTS, source);
      if (got.step !== 'open') throw new Error(got.step);
      expect(await stored(got.incident.id)).toBe(source);
    }
    expect(log.filter(writes('incidents', 'update'))).toEqual([]);
    const refused = cause({ cause_key: 'x' });
    await expect(store.sighted(refused, at(0), PARTS, 'weekly_look' as SeenSource)).rejects.toThrow(
      '23514',
    );
  });

  it.each(['worth_knowing', 'urgent'] as const)(
    'stays through a later sighting by another source and every transition: %s',
    async (level) => {
      const act = { seatId: w.seatId, at: at(5) };
      const { c, id } = await seenBy('daily_look', level);
      expect(await store.sighted(c, at(3), PARTS, 'rival_look')).toMatchObject({
        step: 'still_open',
      });
      expect(await stored(id)).toBe('daily_look');
      await store.acknowledge(id, act);
      expect(await stored(id)).toBe('daily_look');
      expect(await store.recover(id, at(6))).toMatchObject({
        step: 'changed',
        incident: { seen_source: 'daily_look' },
      });
      expect(await stored(id)).toBe('daily_look');

      const accepted = await seenBy('manual_look', level);
      await store.accept(accepted.id, act);
      expect(await store.incident(accepted.id)).toMatchObject({
        close_reason: 'accepted',
        seen_source: 'manual_look',
      });
    },
  );

  it('is not filled in later for one that stored none', async () => {
    const { c, id } = await seenBy(null);
    await store.sighted(c, at(3), PARTS, 'daily_look');
    expect(await stored(id)).toBeNull();
  });
});

describe('another account', () => {
  it('reads and changes nothing of an incident or its deliveries', async () => {
    const d = await pending();
    const id = d.incident_id!;
    const incident = (await store.incident(id))!;
    const before = [await incidentRows(), await deliveryRows()];
    const other = incidentStore(gate(ON), w.sb, w.other.accountId);
    const act = { seatId: w.other.seatId, at: at(1) };
    for (const got of [
      await other.sighted(incident, at(1), PARTS),
      await other.acknowledge(id, act),
      await other.accept(id, act),
      await other.recover(id, at(1)),
      await other.supersede(id, at(1)),
      await other.addDelivery(planned(incident, 2), { status: 'pending' }, at(1)),
      await other.addDelivery(
        { ...planned(incident, 2), account_id: w.other.accountId, site_id: w.other.siteId },
        { status: 'pending' },
        at(1),
      ),
      await other.claim(d.idempotency_key, at(1)),
      await other.settle({ id: d.id, attempts: 1 }, { status: 'sent' }, at(1)),
      await other.bounce(d.id, at(1)),
    ]) {
      expect(got).toEqual({ step: 'not_found' });
    }
    expect([await incidentRows(), await deliveryRows()]).toEqual(before);
    expect(await other.incident(id)).toBeNull();
    expect((await other.incidents()).incidents).toEqual([]);
    expect((await other.incidents({ siteIds: [w.siteId] })).incidents).toEqual([]);
    const rows = supabaseDeliveryRows(gate(ON), w.sb, w.other.accountId);
    expect(await readDeliveries(rows, { siteId: w.siteId })).toEqual([]);
    expect(await readDeliveries(rows, { siteId: w.siteId, incidentId: id })).toEqual([]);
  });

  it('nor does the account itself, of a site it removed', async () => {
    const { id } = await open();
    await w.rows(`update public.sites set removed_at = now() where id = $1`, [w.siteId]);
    expect(await store.incident(id)).toBeNull();
    expect((await store.incidents()).incidents).toEqual([]);
    expect(await store.recover(id, at(1))).toEqual({ step: 'not_found' });
  });
});

describe('the list of incidents', () => {
  it('pages through every one, newest first and then by id, each once', async () => {
    const second = await w.addSite('client-2.lab.crawlmouse.com');
    for (let n = 0; n < 9; n++) {
      // Three share each instant, over two sites.
      await open({ cause_key: `c${n}`, site_id: n % 2 ? second : w.siteId }, Math.floor(n / 3));
    }
    const want = (await w.rows(`select id from public.incidents order by opened_at desc, id`)).map(
      (r) => r.id,
    );
    for (const limit of [1, 2, 4, 9, 50]) {
      const got: string[] = [];
      let after: { opened_at: string; id: string } | undefined;
      do {
        const page = await store.incidents({ limit, after });
        expect(page.incidents.length).toBeLessThanOrEqual(limit);
        got.push(...page.incidents.map((i) => i.id));
        after = page.next ?? undefined;
      } while (after);
      expect(got, `pages of ${limit}`).toEqual(want);
    }
  });

  it('keeps its place when an incident opens between two pages', async () => {
    for (let n = 0; n < 4; n++) await open({ cause_key: `c${n}` }, n);
    const first = await store.incidents({ limit: 2 });
    await open({ cause_key: 'new' }, 9);
    const rest = await store.incidents({ limit: 2, after: first.next! });
    expect([...first.incidents, ...rest.incidents].map((i) => i.cause_key)).toEqual([
      'c3',
      'c2',
      'c1',
      'c0',
    ]);
    expect(rest.next).toBeNull();
  });

  it('is of the sites asked for, open and closed', async () => {
    const second = await w.addSite('client-2.lab.crawlmouse.com');
    await store.recover((await open()).id, at(1));
    await open({ site_id: second });
    const sites = async (siteIds?: string[]) =>
      (await store.incidents({ siteIds })).incidents.map((i) => i.site_id).sort();
    expect(await sites()).toEqual([w.siteId, second].sort());
    expect(await sites([w.siteId])).toEqual([w.siteId]);
    expect(await sites([w.other.siteId])).toEqual([]);
    expect(await sites([])).toEqual([]);
  });

  it('refuses a page of no size', async () => {
    for (const limit of [0, 201, 1.5]) {
      await expect(store.incidents({ limit })).rejects.toThrow(RangeError);
    }
  });
});

describe('a delivery', () => {
  const sent = { status: 'sent', http_status: 200, provider_message_id: 'msg_1' } as const;
  const failed = (minutes: number | null) => ({
    status: 'failed' as const,
    reason: 'http_500',
    http_status: 500,
    error_code: 'provider_error',
    next_retry_at: minutes === null ? null : at(minutes),
  });

  /** Each stored row satisfies the reader's copy of the table's checks; the table held its own. */
  afterEach(async () => {
    const rows = supabaseDeliveryRows(gate(ON), w.sb, w.accountId);
    for (const d of await readDeliveries(rows, { siteId: w.siteId })) {
      expect(DeliverySchema.safeParse(d).success).toBe(true);
      for (const t of [d.created_at, d.updated_at]) expect(t).toMatch(/Z$/);
    }
  });

  it('is stored once for its key, whoever stores it', async () => {
    const p = planned(await open({ level: 'urgent' }));
    const got = await Promise.all(
      Array.from({ length: 4 }, () => store.addDelivery(p, { status: 'pending' }, at(0))),
    );
    expect(got.map((g) => g.step).sort()).toEqual([
      'changed',
      'unchanged',
      'unchanged',
      'unchanged',
    ]);
    expect(new Set(got.map((g) => deliveryOf(g).id)).size).toBe(1);
    expect(await deliveryRows()).toHaveLength(1);
  });

  it('is claimed by one of many, with the attempt counted', async () => {
    const d = await pending();
    const got = await Promise.all(
      Array.from({ length: 6 }, () => store.claim(d.idempotency_key, at(1))),
    );
    expect(got.filter((g) => g.step === 'changed')).toHaveLength(1);
    expect(await store.claim(d.idempotency_key, at(60))).toMatchObject({ step: 'unchanged' });
    expect(await deliveryRows()).toMatchObject([{ status: 'pending', attempts: 1 }]);
  });

  it('claimed between a read and its update is not claimed again', async () => {
    const d = await pending();
    const late = racing(writes('incident_deliveries', 'update'), () =>
      store.claim(d.idempotency_key, at(1)),
    );
    expect(await late.claim(d.idempotency_key, at(1))).toMatchObject({
      step: 'unchanged',
      delivery: { attempts: 1 },
    });
  });

  it('is sent, and is not claimed or settled after', async () => {
    const d = await pending();
    const claimed = deliveryOf(await store.claim(d.idempotency_key, at(1)));
    expect(await store.settle(claimed, sent, at(2))).toMatchObject({ step: 'changed' });
    expect(await store.settle(claimed, failed(3), at(3))).toMatchObject({ step: 'unchanged' });
    expect(await store.claim(d.idempotency_key, at(60))).toMatchObject({ step: 'unchanged' });
    const rows = supabaseDeliveryRows(gate(ON), w.sb, w.accountId);
    expect(await readDeliveries(rows, { siteId: w.siteId })).toEqual([
      { ...d, ...sent, attempts: 1, sent_at: at(2), updated_at: at(2) },
    ]);
  });

  it('is not settled before it is claimed', async () => {
    const d = await pending();
    expect(await store.settle(d, sent, at(1))).toMatchObject({ step: 'unchanged' });
    expect(await deliveryRows()).toMatchObject([{ status: 'pending', attempts: 0 }]);
  });

  it('that failed is retried in its own row when due, five attempts at most', async () => {
    const d = await pending();
    for (let n = 1; n <= 5; n++) {
      const claim = await store.claim(d.idempotency_key, at(n * 10));
      expect(claim, `attempt ${n}`).toMatchObject({
        step: 'changed',
        delivery: { id: d.id, status: 'pending', attempts: n, reason: null, next_retry_at: null },
      });
      await store.settle(deliveryOf(claim), failed(n * 10 + 5), at(n * 10));
      expect(await store.claim(d.idempotency_key, at(n * 10 + 4))).toMatchObject({
        step: 'unchanged',
      });
    }
    expect(await store.claim(d.idempotency_key, at(999))).toMatchObject({ step: 'unchanged' });
    expect(await deliveryRows()).toMatchObject([
      { id: d.id, status: 'failed', attempts: 5, reason: 'http_500', next_retry_at: null },
    ]);
  });

  it('that failed with no retry time is not claimed', async () => {
    const d = await pending();
    await store.settle(
      deliveryOf(await store.claim(d.idempotency_key, at(1))),
      failed(null),
      at(1),
    );
    expect(await store.claim(d.idempotency_key, at(999))).toMatchObject({ step: 'unchanged' });
  });

  it('that bounced is failed, with no time sent, and is not claimed', async () => {
    const d = await pending();
    expect(await store.bounce(d.id, at(1))).toMatchObject({ step: 'unchanged' });
    await store.settle(deliveryOf(await store.claim(d.idempotency_key, at(1))), sent, at(1));
    expect(await store.bounce(d.id, at(2))).toMatchObject({ step: 'changed' });
    expect(await deliveryRows()).toMatchObject([
      { status: 'failed', reason: 'bounced', sent_at: null, updated_at: new Date(at(2)) },
    ]);
    expect(await store.claim(d.idempotency_key, at(999))).toMatchObject({ step: 'unchanged' });
  });

  it('of a digest or a test names no incident', async () => {
    const site = { siteId: w.siteId, accountId: w.accountId };
    const digest = planDigest(['worth_knowing'], site, [email()], at(0), 'UTC')[0]!;
    for (const p of [digest, planTest(site, email(), at(0))]) {
      expect(await store.addDelivery(p, { status: 'pending' }, at(0))).toMatchObject({
        step: 'changed',
        delivery: { incident_id: null, message_kind: p.message_kind },
      });
    }
  });

  it.each([
    ['an address', 'owner@example.com'],
    ['an address in words', 'to owner@example.com'],
    ['a webhook URL', 'https://hooks.slack.com/services/T0/B0/x'],
    ['a webhook with no scheme', 'hooks.slack.com/services/T0/B0/x'],
  ])('that would store %s is refused', async (_what, raw) => {
    const p = planned(await open({ level: 'urgent' }));
    const add = (over: Partial<PlannedDelivery>) =>
      store.addDelivery({ ...p, ...over }, { status: 'pending' }, at(0));
    await expect(add({ destination_label: raw })).rejects.toThrow(RangeError);
    await expect(add({ idempotency_key: `opened:${raw}` })).rejects.toThrow(RangeError);
    expect(await deliveryRows()).toEqual([]);
    for (const [n, label] of [
      'o…@example.com',
      'o***@example.com',
      '#alerts',
      'example.com',
    ].entries()) {
      const got = await add({ destination_label: label, idempotency_key: `k${n}` });
      expect(got.step, label).toBe('changed');
    }
  });
});

describe('five urgent incidents on one site in a day', () => {
  it('are all stored and all listed, and the ones over the cap are never claimed', async () => {
    const ids: string[] = [];
    for (let n = 0; n < 5; n++) {
      const incident = await open({ level: 'urgent' as Level, cause_key: `c${n}` }, n);
      ids.unshift(incident.id);
      await store.addDelivery(
        planned(incident),
        n < 3 ? { status: 'pending' } : { status: 'suppressed', reason: 'daily_cap' },
        at(n),
      );
    }
    const listed = async (list = {}) => (await store.incidents(list)).incidents.map((i) => i.id);
    // The incident list reads the account, and the Timeline one site.
    expect(await listed()).toEqual(ids);
    expect(await listed({ siteIds: [w.siteId] })).toEqual(ids);
    for (const id of ids) expect(await store.incident(id)).toMatchObject({ id });

    const claims = await Promise.all(
      (await deliveryRows()).map((d) => store.claim(d.idempotency_key as string, at(60))),
    );
    expect(claims.map((c) => c.step)).toEqual([
      'changed',
      'changed',
      'changed',
      'unchanged',
      'unchanged',
    ]);
    expect((await deliveryRows()).slice(3)).toMatchObject([
      { status: 'suppressed', reason: 'daily_cap', attempts: 0, next_retry_at: null },
      { status: 'suppressed', reason: 'daily_cap', attempts: 0, next_retry_at: null },
    ]);
  });
});
