import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Call } from '@/__tests__/helpers/postgrest-pglite';

// POST /api/incidents/[id]/state (issue #663) over PGlite with every migration applied and the
// incident tables #638 adds. The caller's session is the PostgREST stand-in signed in as them, so row
// security and column grants apply; the service role is the stand-in as service_role.

const h = vi.hoisted(() => ({
  db: null as unknown,
  userId: null as string | null,
  log: [] as string[],
  /** Runs ahead of each service-role request: a change made by someone else in between. */
  beforeAdmin: null as null | ((request: readonly unknown[][]) => Promise<void>),
  sends: [] as unknown[],
  /** Read the switches with the shipped reader. */
  shipped: false,
}));

vi.mock('@/lib/supabase/server', async () => {
  const { postgrestOver } = await import('@/__tests__/helpers/postgrest-pglite');
  return {
    supabaseServer: async () => ({
      ...postgrestOver(h.db as never, h.userId ? { as: { userId: h.userId } } : {}),
      auth: {
        getUser: async () => {
          h.log.push('getUser');
          return { data: { user: h.userId ? { id: h.userId } : null }, error: null };
        },
      },
    }),
  };
});
vi.mock('@/lib/supabase/admin', async () => {
  const { postgrestOver } = await import('@/__tests__/helpers/postgrest-pglite');
  return {
    supabaseAdmin: () => {
      h.log.push('supabaseAdmin');
      return postgrestOver(h.db as never, { before: async (r) => h.beforeAdmin?.(r) });
    },
  };
});
// The shipped reader of V2_INCIDENT_ALERTS is off until the variable may be read (its own comment);
// the last test here is over that one.
vi.mock('@/lib/v2/monitor/incident-state-switch', async (original) => {
  const real = await original<typeof import('@/lib/v2/monitor/incident-state-switch')>();
  const { connectedSwitches } = await import('@/lib/v2/monitor/test-support/incident-switches');
  return {
    ...real,
    incidentSwitches: (env: Record<string, string | undefined>) =>
      (h.shipped ? real.incidentSwitches : connectedSwitches)(env),
  };
});
vi.mock('@/lib/inngest', () => ({
  inngest: { send: async (e: unknown) => void h.sends.push(e), createFunction: () => ({}) },
}));

import { incidentsWorld, type IncidentsWorld } from '@/lib/v2/monitor/test-support/incidents-world';
import * as route from './route';

let w: IncidentsWorld;

beforeAll(async () => {
  w = await incidentsWorld();
  h.db = w.db;
}, 300_000);
afterAll(async () => w.db.close());

const fetchSpy = vi.fn();
beforeEach(async () => {
  h.userId = w.userId;
  h.log.length = 0;
  h.sends.length = 0;
  h.beforeAdmin = null;
  fetchSpy.mockReset();
  vi.stubGlobal('fetch', fetchSpy);
  vi.stubEnv('V2_MONITORING_ENGINE', '1');
  vi.stubEnv('V2_INCIDENT_ALERTS', '1');
  vi.stubEnv('V2_SPRINT_PREVIEW_USERS', '');
  await w.tier('pro');
});
afterEach(() => {
  // No answer sends anything, to anyone, by any means.
  expect(h.sends).toEqual([]);
  expect(fetchSpy).not.toHaveBeenCalled();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const post = (id: string, body: unknown, raw?: BodyInit) =>
  route.POST(
    new Request(`https://crawlmouse.com/api/incidents/${id}/state`, {
      method: 'POST',
      headers: { origin: 'https://crawlmouse.com', 'content-type': 'application/json' },
      body: raw ?? JSON.stringify(body),
    }),
    { params: Promise.resolve({ id }) },
  );
const answer = async (res: Response) => [res.status, await res.json()];
const NOT_FOUND = [404, { code: 'not_found' }];

/** The answer to `ask`, having checked that the row is as it was. */
async function leaves(id: string, ask: () => Promise<Response>) {
  const before = await w.incident(id);
  const res = await answer(await ask());
  expect(await w.incident(id)).toEqual(before);
  return res;
}

const isWrite = (r: readonly unknown[][]) => r.some((c) => c[0] === 'update');

describe('POST /api/incidents/[id]/state', () => {
  it('acknowledges: the seat and the time are stored, and the incident stays open', async () => {
    const id = await w.open();
    const res = await post(id, { action: 'acknowledge', note: 'On it <b>now</b>' });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ changed: true, incident: { id, closed_at: null } });
    const row = await w.incident(id);
    expect(row).toMatchObject({
      acknowledged_by: w.seatId,
      acknowledged_note: 'On it <b>now</b>',
      accepted_by: null,
      closed_at: null,
      close_reason: null,
    });
    expect(row.acknowledged_by).not.toBe(w.userId);
    expect(row.acknowledged_at).toBeInstanceOf(Date);
  });

  it('accepts: the seat, the times and the reason are stored, and the incident is closed', async () => {
    const id = await w.open();
    const res = await post(id, { action: 'accept', note: 'We meant it' });
    expect(res.status).toBe(200);
    const row = await w.incident(id);
    expect(row).toMatchObject({
      accepted_by: w.seatId,
      accepted_note: 'We meant it',
      close_reason: 'accepted',
      acknowledged_by: null,
      acknowledged_note: null,
    });
    expect(row.closed_at).toEqual(row.accepted_at);
  });

  it('an acknowledged incident can still be accepted, and keeps who acknowledged it', async () => {
    const id = await w.open();
    await post(id, { action: 'acknowledge' });
    const first = await w.incident(id);
    expect((await post(id, { action: 'accept' })).status).toBe(200);
    expect(await w.incident(id)).toMatchObject({
      acknowledged_at: first.acknowledged_at,
      acknowledged_by: w.seatId,
      close_reason: 'accepted',
    });
  });

  it.each(['acknowledge', 'accept'])(
    'a repeated %s changes nothing and says so',
    async (action) => {
      const id = await w.open();
      await post(id, { action, note: 'first' });
      const [status, body] = await leaves(id, () => post(id, { action, note: 'second' }));
      expect([status, (body as { changed: boolean }).changed]).toEqual([200, false]);
    },
  );

  it.each(['acknowledge', 'accept'])('%s leaves a recovered incident as it is: 409', async (a) => {
    const id = await w.open({ closed_at: '2026-12-29T09:00:00Z', close_reason: 'recovered' });
    const [status, body] = await leaves(id, () => post(id, { action: a }));
    expect(status).toBe(409);
    expect(body).toMatchObject({
      code: 'incident_closed',
      incident: { close_reason: 'recovered' },
    });
  });

  it.each(['acknowledge', 'accept'])(
    'a recovery stored just before the %s is written is not overwritten',
    async (action) => {
      const id = await w.open();
      h.beforeAdmin = async (r) => {
        if (!isWrite(r)) return;
        h.beforeAdmin = null;
        await w.rows(
          `update public.incidents set closed_at = '2026-12-29T09:00:00Z', close_reason = 'recovered'
            where id = $1`,
          [id],
        );
      };
      expect((await post(id, { action })).status).toBe(409);
      expect(h.beforeAdmin).toBeNull();
      expect(await w.incident(id)).toMatchObject({
        close_reason: 'recovered',
        acknowledged_at: null,
        accepted_at: null,
      });
    },
  );

  it('two people at once: the first acknowledgement stands', async () => {
    const id = await w.open();
    const other = await w.seat('account_manager');
    h.beforeAdmin = async (r) => {
      if (!isWrite(r)) return;
      h.beforeAdmin = null;
      await w.rows(
        `update public.incidents set acknowledged_at = '2026-12-29T09:00:00Z', acknowledged_by = $2
          where id = $1`,
        [id, other.seatId],
      );
    };
    expect(await answer(await post(id, { action: 'acknowledge' }))).toMatchObject([
      200,
      { changed: false },
    ]);
    expect(await w.incident(id)).toMatchObject({ acknowledged_by: other.seatId });
  });

  it('an urgent incident past the day’s cap can be acknowledged and accepted', async () => {
    const id = await w.open();
    await w.rows(
      `insert into public.incident_deliveries (incident_id, site_id, account_id, idempotency_key,
         message_kind, level, channel, destination_hash, status, reason)
       values ($1, $2, $3, $4, 'opened', 'urgent', 'email', repeat('a', 64), 'suppressed', 'daily_cap')`,
      [id, w.siteId, w.accountId, `opened:${id}`],
    );
    const deliveries = () => w.rows(`select * from public.incident_deliveries`);
    const before = await deliveries();
    expect((await post(id, { action: 'acknowledge' })).status).toBe(200);
    expect((await post(id, { action: 'accept' })).status).toBe(200);
    // Its suppressed message is not sent, retried or joined by another.
    expect(await deliveries()).toEqual(before);
  });

  it('an incident opened a moment ahead of this clock closes no earlier than it opened', async () => {
    const soon = new Date(Date.now() + 60_000).toISOString();
    const id = await w.open({ opened_at: soon, last_seen_at: soon });
    expect((await post(id, { action: 'accept' })).status).toBe(200);
    const row = await w.incident(id);
    expect(row.closed_at).toEqual(row.opened_at);
  });
});

describe('who may change an incident', () => {
  it('an account manager whose sites hold it may, and their own seat is stored', async () => {
    const id = await w.open();
    const manager = await w.seat('account_manager', [w.siteId]);
    h.userId = manager.userId;
    expect((await post(id, { action: 'acknowledge' })).status).toBe(200);
    expect(await w.incident(id)).toMatchObject({ acknowledged_by: manager.seatId });
  });

  it('a developer seat is 403 role_refused and writes nothing', async () => {
    const id = await w.open();
    h.userId = (await w.seat('developer')).userId;
    for (const action of ['acknowledge', 'accept'])
      expect(await leaves(id, () => post(id, { action }))).toEqual([403, { code: 'role_refused' }]);
  });

  it('the same 404 for a missing incident, another account’s and one outside the seat’s sites, whatever the role', async () => {
    const theirs = await w.stranger(`other-${randomUUID().slice(0, 8)}.lab.crawlmouse.com`);
    const elsewhere = await w.addSite(w.accountId, 'blog.lab.crawlmouse.com');
    const foreign = await w.open({ site_id: theirs.siteId });
    const outside = await w.open();
    for (const role of ['account_manager', 'developer'] as const) {
      h.userId = (await w.seat(role, [elsewhere])).userId;
      expect(await answer(await post(randomUUID(), { action: 'accept' }))).toEqual(NOT_FOUND);
      expect(await leaves(foreign, () => post(foreign, { action: 'accept' }))).toEqual(NOT_FOUND);
      expect(await leaves(outside, () => post(outside, { action: 'accept' }))).toEqual(NOT_FOUND);
    }
    h.userId = theirs.userId;
    h.log.length = 0;
    expect(await leaves(outside, () => post(outside, { action: 'accept' }))).toEqual(NOT_FOUND);
    expect(h.log).toEqual(['getUser']);
  });

  it('a seat no longer active is a 404', async () => {
    const id = await w.open();
    const gone = await w.seat('account_manager');
    const remove = () =>
      w.rows(`update public.seats set status = 'removed', removed_at = now() where id = $1`, [
        gone.seatId,
      ]);
    h.userId = gone.userId;
    // Removed while the request runs: after every check of the route, before the write.
    h.beforeAdmin = async (r) => {
      if (r.some((c) => c[0] === 'from' && c[1] === 'seats')) await remove();
    };
    expect(await leaves(id, () => post(id, { action: 'accept' }))).toEqual(NOT_FOUND);
    // And from then on.
    h.beforeAdmin = null;
    expect(await leaves(id, () => post(id, { action: 'accept' }))).toEqual(NOT_FOUND);
  });

  it('a Free account is refused and writes nothing; an active trial may, an ended one may not', async () => {
    const id = await w.open();
    await w.tier('free');
    const refused = [402, { code: 'upgrade_required' }];
    expect(await leaves(id, () => post(id, { action: 'accept' }))).toEqual(refused);
    const trial = (ends: string) =>
      w.rows(
        `update public.accounts set state = 'pro_trial', tier = 'pro', trial_variant = 'no_card',
           trial_ends_at = now() + $2::interval, trial_used_at = now() - interval '8 days',
           current_subscription_id = null,
           state_history = jsonb_build_array(state_history -> 0,
             jsonb_build_object('state', 'pro_trial', 'since', now()))
          where id = $1`,
        [w.accountId, ends],
      );
    await trial('-1 day');
    expect(await leaves(id, () => post(id, { action: 'accept' }))).toEqual(refused);
    await trial('3 days');
    expect((await post(id, { action: 'accept' })).status).toBe(200);
  });

  it('a caller with no session is 401 and reaches no data', async () => {
    const id = await w.open();
    h.userId = null;
    expect(await leaves(id, () => post(id, { action: 'accept' }))).toEqual([
      401,
      { code: 'auth_required' },
    ]);
    expect(h.log).toEqual(['getUser']);
  });
});

describe('the switches', () => {
  const env = (engine: string, alerts: string, users = '') => {
    vi.stubEnv('V2_MONITORING_ENGINE', engine);
    vi.stubEnv('V2_INCIDENT_ALERTS', alerts);
    vi.stubEnv('V2_SPRINT_PREVIEW_USERS', users);
  };

  it.each([
    ['1', ''],
    ['', '1'],
    ['1', 'true'],
    ['0', '1'],
    ['preview', ''],
  ])('engine %j and incidents %j: 404 before the session is read', async (engine, alerts) => {
    const id = await w.open();
    env(engine, alerts, w.userId);
    expect(await leaves(id, () => post(id, { action: 'accept' }))).toEqual(NOT_FOUND);
    expect(h.log).toEqual([]);
  });

  it.each([
    ['preview', 'preview'],
    ['1', 'preview'],
    ['preview', '1'],
  ])('engine %j and incidents %j: only a listed user of the account', async (engine, alerts) => {
    const id = await w.open();
    env(engine, alerts, randomUUID());
    expect(await leaves(id, () => post(id, { action: 'accept' }))).toEqual(NOT_FOUND);

    // A listed colleague turns the account on, and still not for the person who is not listed.
    const colleague = await w.seat('account_manager');
    env(engine, alerts, colleague.userId);
    expect(await leaves(id, () => post(id, { action: 'accept' }))).toEqual(NOT_FOUND);
    h.userId = colleague.userId;
    expect((await post(id, { action: 'accept' })).status).toBe(200);
  });

  it('a switch turned off between the check and the write stops the write', async () => {
    const id = await w.open();
    h.beforeAdmin = async (r) => {
      // The last read before the write is the seat's.
      if ((r as readonly Call[]).some((c) => c[0] === 'from' && c[1] === 'seats')) env('1', '');
    };
    expect(await leaves(id, () => post(id, { action: 'accept' }))).toEqual(NOT_FOUND);
  });
});

describe('what the route takes', () => {
  it.each<[string, unknown]>([
    ['an unknown action', { action: 'recover' }],
    ['the link’s own word', { action: 'intended' }],
    ['a list of actions', { action: ['accept'] }],
    ['a number', { action: 1 }],
    ['no action', { note: 'x' }],
    ['an empty note', { action: 'accept', note: '' }],
    ['a note of 501 characters', { action: 'accept', note: 'é'.repeat(501) }],
    ['a note that is not text', { action: 'accept', note: { a: 1 } }],
    ['a null note', { action: 'accept', note: null }],
    ['a note with a NUL', { action: 'accept', note: 'a\0b' }],
    ['half a surrogate pair', { action: 'accept', note: 'a\ud83d' }],
    ['another field', { action: 'accept', accepted_by: randomUUID() }],
    ['a list', [{ action: 'accept' }]],
    ['null', null],
  ])('%s is 400 and writes nothing', async (_name, body) => {
    const id = await w.open();
    expect(await leaves(id, () => post(id, body))).toEqual([400, { code: 'invalid' }]);
  });

  it.each<[string, BodyInit]>([
    ['broken JSON', '{"action":"accept"'],
    ['no body', ''],
    ['a form', 'action=accept'],
    ['bytes that are not UTF-8', new Uint8Array([0x22, 0xff, 0x22])],
    ['a body over the cap', `{"action":"accept"${' '.repeat(9000)}}`],
  ])('%s is 400 and writes nothing', async (_name, raw) => {
    const id = await w.open();
    expect(await leaves(id, () => post(id, null, raw))).toEqual([400, { code: 'invalid' }]);
  });

  it('takes a note of 500 characters, however many bytes they are', async () => {
    const id = await w.open();
    const note = '😀'.repeat(500);
    const escaped = `{"action":"accept","note":"${'\\ud83d\\ude00'.repeat(500)}"}`;
    expect((await post(id, null, escaped)).status).toBe(200);
    expect(await w.incident(id)).toMatchObject({ accepted_note: note });
  });

  it.each(['1', 'incident', '../../me', `${randomUUID()}x`, randomUUID().toUpperCase() + "'"])(
    'an id that is not one (%s) is a 404',
    async (id) => {
      expect(await answer(await post(id, { action: 'accept' }))).toEqual(NOT_FOUND);
    },
  );

  it('answers POST alone, so a GET or a HEAD can change nothing', () => {
    const methods = ['GET', 'HEAD', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'];
    expect(methods.filter((m) => m in route)).toEqual([]);
  });
});

describe('as shipped', () => {
  afterEach(() => {
    h.shipped = false;
  });

  it('with neither switch set, the default: 404, and nothing is read', async () => {
    const id = await w.open();
    h.shipped = true;
    vi.stubEnv('V2_MONITORING_ENGINE', undefined);
    vi.stubEnv('V2_INCIDENT_ALERTS', undefined);
    expect(await leaves(id, () => post(id, { action: 'accept' }))).toEqual(NOT_FOUND);
    expect(h.log).toEqual([]);
  });
});
