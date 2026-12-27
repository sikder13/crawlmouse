import { describe, expect, it } from 'vitest';
import { GRADE_VERSION } from '@crawlmouse/engine/v2/pipeline';
import { IdSchema, type Check } from '@crawlmouse/types/v2';
import { bucketedKey, checkIdOfKey } from './ids';
import { DEFAULT_PAGE_CAP } from './limits';
import { requestCheck, type RequestDeps } from './request';
import type { EntitlementClock } from '../../entitlement-v2';
import type { QueuedCheck, RequestSite } from './store';

const SITE: RequestSite = {
  id: '22222222-2222-4222-8222-222222222222',
  account_id: '33333333-3333-4333-8333-333333333333',
  host: 'shop.example.com',
  next_check_at: '2026-11-09T03:15:00+00:00',
};
// 2026-11-08T12:00:00Z is a whole number of 2-minute and 10-minute buckets.
const NOON = Date.UTC(2026, 10, 8, 12, 0, 0);

/** A store whose insert does nothing on an existing id, as `on conflict (id) do nothing` does. */
const FREE: EntitlementClock = {
  state: 'free',
  tier: 'free',
  pastDueTier: null,
  pastDueSince: null,
  trialVariant: null,
  trialEndsAt: null,
};

function harness(site: RequestSite = SITE, account: EntitlementClock = FREE) {
  const rows = new Map<string, QueuedCheck>();
  const clocks: string[] = [];
  const sent: Parameters<RequestDeps['send']>[0][] = [];
  let clock = NOON;
  let ids = 0;
  const deps: RequestDeps = {
    store: {
      requestSite: async (id) => {
        expect(id).toBe(site.id);
        return site;
      },
      accountClock: async (id) => (clocks.push(id), account),
      insertQueued: async (row) => {
        if (rows.has(row.id)) return false;
        rows.set(row.id, row);
        return true;
      },
    },
    send: async (e) => {
      sent.push(e);
    },
    now: () => clock,
    newId: () => `44444444-4444-4444-8444-${String(++ids).padStart(12, '0')}`,
  };
  return { deps, rows, sent, clocks, at: (ms: number) => (clock = ms) };
}

// Row 17: a full render is a manual check under the id its request took the month's use for, never
// a bucket's, and its event says so.
describe('requestCheck for a full render (row 17)', () => {
  const ID = '55555555-5555-4555-8555-555555555555';

  it('queues the check under the id it is given, with fullRender on its event and a fresh event id', async () => {
    const h = harness();
    const out = await requestCheck(h.deps, {
      siteId: SITE.id,
      trigger: 'manual',
      fullRender: { checkId: ID },
    });
    expect(out).toEqual({ checkId: ID, created: true });
    expect([...h.rows.keys()]).toEqual([ID]);
    expect(h.sent).toHaveLength(1);
    expect(h.sent[0]!.data).toMatchObject({ checkId: ID, trigger: 'manual', fullRender: true });
    expect(h.sent[0]!.id).not.toMatch(/:manual:/);
  });

  it('a second full render in the same bucket is its own check, not the bucket’s', async () => {
    const h = harness();
    const bucketed = await requestCheck(h.deps, { siteId: SITE.id, trigger: 'manual' });
    const full = await requestCheck(h.deps, {
      siteId: SITE.id,
      trigger: 'manual',
      fullRender: { checkId: ID },
    });
    expect(full.checkId).toBe(ID);
    expect(full.checkId).not.toBe(bucketed.checkId);
    expect(h.sent[0]!.data.fullRender).toBeUndefined();
    expect(h.sent[1]!.data.fullRender).toBe(true);
  });
});

describe('requestCheck (D13)', () => {
  it('two manual requests in one 2-minute bucket make one row and one event id', async () => {
    const h = harness();
    const first = await requestCheck(h.deps, { siteId: SITE.id, trigger: 'manual' });
    h.at(NOON + 119_999);
    const second = await requestCheck(h.deps, { siteId: SITE.id, trigger: 'manual' });
    expect(second.checkId).toBe(first.checkId);
    expect([first.created, second.created]).toEqual([true, false]);
    expect(h.rows.size).toBe(1);
    expect(h.sent.map((e) => e.id)).toEqual([
      `check:${SITE.id}:manual:${NOON / 120_000}`,
      `check:${SITE.id}:manual:${NOON / 120_000}`,
    ]);
  });

  it('the next bucket is another check', async () => {
    const h = harness();
    const first = await requestCheck(h.deps, { siteId: SITE.id, trigger: 'manual' });
    h.at(NOON + 120_000);
    const second = await requestCheck(h.deps, { siteId: SITE.id, trigger: 'manual' });
    expect(second.checkId).not.toBe(first.checkId);
    expect(h.rows.size).toBe(2);
  });

  it('keys a scheduled request on next_check_at, whatever the time', async () => {
    const h = harness();
    const a = await requestCheck(h.deps, { siteId: SITE.id, trigger: 'scheduled' });
    h.at(NOON + 3_600_000);
    const b = await requestCheck(h.deps, { siteId: SITE.id, trigger: 'scheduled' });
    expect(b.checkId).toBe(a.checkId);
    expect(h.sent[0]!.id).toBe(`check:${SITE.id}:scheduled:2026-11-09T03:15:00.000Z`);
  });

  it('refuses a scheduled request for a site with no next_check_at', async () => {
    const h = harness({ ...SITE, next_check_at: null });
    await expect(requestCheck(h.deps, { siteId: SITE.id, trigger: 'scheduled' })).rejects.toThrow(
      /no next_check_at/,
    );
    expect(h.sent).toEqual([]);
  });

  it("sends a Pro site's check its plan's page cap, and a Free or unkept site's the default (row 16)", async () => {
    const pro: EntitlementClock = { ...FREE, state: 'pro', tier: 'pro' };
    const capOf = async (site: RequestSite, account: EntitlementClock) => {
      const h = harness(site, account);
      await requestCheck(h.deps, { siteId: SITE.id, trigger: 'manual' });
      return { cap: h.sent[0]!.data.pageCap, read: h.clocks };
    };
    expect(await capOf(SITE, pro)).toEqual({ cap: 2000, read: [SITE.account_id] });
    expect(await capOf(SITE, FREE)).toEqual({ cap: DEFAULT_PAGE_CAP, read: [SITE.account_id] });
    expect(await capOf({ ...SITE, account_id: null, next_check_at: null }, pro)).toEqual({
      cap: DEFAULT_PAGE_CAP,
      read: [],
    });
  });

  it('reads the plan before it inserts, so a read that fails leaves no queued check', async () => {
    const h = harness();
    h.deps.store.accountClock = async () => {
      throw new Error('accounts unavailable');
    };
    await expect(requestCheck(h.deps, { siteId: SITE.id, trigger: 'manual' })).rejects.toThrow(
      'accounts unavailable',
    );
    expect([h.rows.size, h.sent.length]).toEqual([0, 0]);
  });

  it('keys a sentinel request on its UTC day, apart from the scheduled check (row 23)', async () => {
    const h = harness();
    const req = { siteId: SITE.id, trigger: 'scheduled', sentinelDay: '2026-11-08' } as const;
    const first = await requestCheck(h.deps, req);
    h.at(NOON + 11 * 60 * 60 * 1000);
    const again = await requestCheck(h.deps, req);
    const scheduled = await requestCheck(h.deps, { siteId: SITE.id, trigger: 'scheduled' });
    const next = await requestCheck(h.deps, { ...req, sentinelDay: '2026-11-09' });
    expect(again.checkId).toBe(first.checkId);
    expect(first.checkId).toBe(checkIdOfKey(`check:${SITE.id}:sentinel:2026-11-08`));
    expect(new Set([first.checkId, scheduled.checkId, next.checkId]).size).toBe(3);
    expect(h.rows.get(first.checkId)?.trigger).toBe('scheduled');
    expect(h.sent[0]!.id).toBe(`check:${SITE.id}:sentinel:2026-11-08`);
  });

  it('keys a sentinel request on a site with no next_check_at', async () => {
    const h = harness({ ...SITE, next_check_at: null });
    const r = await requestCheck(h.deps, {
      siteId: SITE.id,
      trigger: 'scheduled',
      sentinelDay: '2026-11-08',
    });
    expect(r.created).toBe(true);
  });

  it.each([
    ['a site no account keeps', { ...SITE, account_id: null }, '2026-11-08'],
    ['a day that is not a date', SITE, '2026-11-08T00:00'],
  ])('refuses a sentinel request for %s', async (_, site, day) => {
    const h = harness(site);
    await expect(
      requestCheck(h.deps, { siteId: SITE.id, trigger: 'scheduled', sentinelDay: day }),
    ).rejects.toThrow(/sentinel/);
    expect(h.rows.size).toBe(0);
  });

  it('keys re-checks and deploys on their own buckets', () => {
    const k = { siteId: SITE.id, kept: true, now: NOON + 599_999, nextCheckAt: null };
    expect(bucketedKey({ ...k, trigger: 'fix_recheck' })).toBe(
      `check:${SITE.id}:recheck:${Math.floor((NOON + 599_999) / 120_000)}`,
    );
    expect(bucketedKey({ ...k, trigger: 'deploy' })).toBe(
      `check:${SITE.id}:deploy:${NOON / 600_000}`,
    );
    expect(bucketedKey({ ...k, trigger: 'first_audit' })).toBeNull();
  });

  it('gives an audit nobody keeps a fresh check, keyed by its id, that expires in 24 hours', async () => {
    const h = harness({ ...SITE, account_id: null, next_check_at: null });
    const a = await requestCheck(h.deps, { siteId: SITE.id, trigger: 'manual' });
    const b = await requestCheck(h.deps, { siteId: SITE.id, trigger: 'manual' });
    expect(a.checkId).not.toBe(b.checkId);
    expect(h.sent.map((e) => e.id)).toEqual([`check:anon:${a.checkId}`, `check:anon:${b.checkId}`]);
    expect(h.rows.get(a.checkId)!.expires_at).toBe('2026-11-09T12:00:00.000Z');
  });

  it('creates the check at the Readable-point grade version only with V2_READABLE_POINT=1', async () => {
    const off = harness();
    const a = await requestCheck(off.deps, { siteId: SITE.id, trigger: 'manual' });
    expect(off.rows.get(a.checkId)!.grade_version).toBe(GRADE_VERSION);
    const on = harness();
    const b = await requestCheck(
      { ...on.deps, env: { V2_READABLE_POINT: '1' } },
      { siteId: SITE.id, trigger: 'manual' },
    );
    expect(on.rows.get(b.checkId)!.grade_version).toBe('2.1.0');
  });

  it('creates the check at an AI-letter grade version only with V2_AI_LETTER_THREE_PARTS=1', async () => {
    const at = async (env: Record<string, string>) => {
      const h = harness();
      const { checkId } = await requestCheck(
        { ...h.deps, env },
        { siteId: SITE.id, trigger: 'manual' },
      );
      return h.rows.get(checkId)!.grade_version;
    };
    expect(await at({})).toBe(GRADE_VERSION);
    expect(await at({ V2_AI_LETTER_THREE_PARTS: '1' })).toBe('2.2.0');
    expect(await at({ V2_AI_LETTER_THREE_PARTS: '1', V2_READABLE_POINT: '1' })).toBe('2.3.0');
    // V2_FAIR_RULES=1 counts only with both of the others (issue #595)
    expect(await at({ V2_FAIR_RULES: '1', V2_READABLE_POINT: '1' })).toBe('2.1.0');
    expect(
      await at({ V2_FAIR_RULES: '1', V2_AI_LETTER_THREE_PARTS: '1', V2_READABLE_POINT: '1' }),
    ).toBe('2.4.0');
  });

  it('writes the queued row and the event the run reads', async () => {
    const h = harness();
    const { checkId } = await requestCheck(h.deps, {
      siteId: SITE.id,
      trigger: 'manual',
      requestedByUserId: 'u1',
    });
    expect(h.rows.get(checkId)).toEqual({
      id: checkId,
      site_id: SITE.id,
      trigger: 'manual',
      grade_version: GRADE_VERSION,
      queued_at: '2026-11-08T12:00:00.000Z',
      heartbeat_at: '2026-11-08T12:00:00.000Z',
      expires_at: null,
    });
    expect(h.sent[0]).toMatchObject({
      name: 'check.requested',
      data: {
        checkId,
        siteId: SITE.id,
        accountId: SITE.account_id,
        host: 'shop.example.com',
        // The engine's canonical spelling: canonicalizeUrl drops the root path's slash.
        homepageUrl: 'https://shop.example.com',
        trigger: 'manual',
        pageCap: DEFAULT_PAGE_CAP,
        requestedByUserId: 'u1',
      },
    });
  });

  it('a bucketed request retried after its send failed finds its row and sends the same event id (correctness 7)', async () => {
    const h = harness();
    const send = h.deps.send;
    h.deps.send = async () => {
      throw new Error('send failed');
    };
    await expect(requestCheck(h.deps, { siteId: SITE.id, trigger: 'manual' })).rejects.toThrow(
      'send failed',
    );
    h.deps.send = send;
    const retry = await requestCheck(h.deps, { siteId: SITE.id, trigger: 'manual' });
    expect(retry.created).toBe(false);
    expect(h.rows.size).toBe(1);
    expect(h.sent.map((e) => e.id)).toEqual([`check:${SITE.id}:manual:${NOON / 120_000}`]);
  });

  it('a first audit retried after its send failed writes a second row and sends a second event id (correctness 7)', async () => {
    const h = harness();
    const send = h.deps.send;
    h.deps.send = async () => {
      throw new Error('send failed');
    };
    await expect(requestCheck(h.deps, { siteId: SITE.id, trigger: 'first_audit' })).rejects.toThrow(
      'send failed',
    );
    h.deps.send = send;
    const retry = await requestCheck(h.deps, { siteId: SITE.id, trigger: 'first_audit' });
    expect(retry.created).toBe(true);
    expect(h.rows.size).toBe(2);
    expect(h.sent.map((e) => e.id)).toEqual([`check:${SITE.id}:first_audit:${retry.checkId}`]);
  });

  it('derives a version-8 UUID from the key that the contract accepts', () => {
    const id = checkIdOfKey(`check:${SITE.id}:manual:1`);
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(IdSchema.safeParse(id).success).toBe(true);
    expect(checkIdOfKey(`check:${SITE.id}:manual:1`)).toBe(id);
    expect(checkIdOfKey(`check:${SITE.id}:manual:2`)).not.toBe(id);
  });
});

describe('requestCheck: the next bucket for a re-check whose bucket’s check has started (D11)', () => {
  const B = NOON / 120_000;
  /** The harness with a `checkStatus` that reads the statuses set here. */
  function withStatus(statuses: Record<string, Check['status']>) {
    const h = harness();
    const asked: string[] = [];
    h.deps.store.checkStatus = async (id) => {
      asked.push(id);
      return statuses[id] ?? null;
    };
    return { ...h, asked };
  }

  it.each([
    ['manual', 'manual', 'running'],
    ['manual', 'manual', 'finished'],
    ['fix_recheck', 'recheck', 'running'],
    ['fix_recheck', 'recheck', 'failed'],
  ] as const)(
    '%s (key word %s), its bucket’s check %s → the next bucket',
    async (trigger, word, status) => {
      const current = checkIdOfKey(`check:${SITE.id}:${word}:${B}`);
      const h = withStatus({ [current]: status });
      const got = await requestCheck(h.deps, { siteId: SITE.id, trigger });
      const nextKey = `check:${SITE.id}:${word}:${B + 1}`;
      expect(got).toEqual({ checkId: checkIdOfKey(nextKey), created: true });
      expect(h.sent.map((e) => e.id)).toEqual([nextKey]);
      expect(h.asked).toEqual([current]);
    },
  );

  it.each([
    ['still queued', 'queued' as const],
    ['not there', undefined],
  ])('keeps the bucket when its check is %s', async (_, status) => {
    const current = checkIdOfKey(`check:${SITE.id}:manual:${B}`);
    const h = withStatus(status === undefined ? {} : { [current]: status });
    const got = await requestCheck(h.deps, { siteId: SITE.id, trigger: 'manual' });
    expect(got.checkId).toBe(current);
    expect(h.sent.map((e) => e.id)).toEqual([`check:${SITE.id}:manual:${B}`]);
  });

  it('a repeat in the same bucket after its check started finds the next bucket’s check, once', async () => {
    const current = checkIdOfKey(`check:${SITE.id}:manual:${B}`);
    const h = withStatus({ [current]: 'running' });
    const a = await requestCheck(h.deps, { siteId: SITE.id, trigger: 'manual' });
    const b = await requestCheck(h.deps, { siteId: SITE.id, trigger: 'manual' });
    expect(b.checkId).toBe(a.checkId);
    expect([a.created, b.created]).toEqual([true, false]);
    expect(h.rows.size).toBe(1);
  });

  it.each(['scheduled', 'deploy', 'first_audit'] as const)(
    'does not read a status for %s',
    async (trigger) => {
      const h = withStatus({});
      await requestCheck(h.deps, { siteId: SITE.id, trigger });
      expect(h.asked).toEqual([]);
    },
  );

  it('a store with no status read keeps the bucket', async () => {
    const h = harness();
    const got = await requestCheck(h.deps, { siteId: SITE.id, trigger: 'manual' });
    expect(got.checkId).toBe(checkIdOfKey(`check:${SITE.id}:manual:${B}`));
  });
});
