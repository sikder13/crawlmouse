import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import {
  fullRenderControl,
  fullRenderReadiness,
  nextUtcMidnight,
  readFullRenderControl,
} from './full-render';

const READY = {
  V2_READABLE_POINT: '1',
  CLOUDFLARE_ACCOUNT_ID: 'acct',
  CLOUDFLARE_BROWSER_RENDERING_TOKEN: 'tok',
  RENDER_MAX_BROWSER_SECONDS_PER_CHECK: '900',
  RENDER_MAX_BROWSER_SECONDS_PER_DAY: '36000',
};

describe('fullRenderReadiness (row 17)', () => {
  it('is ready with the Readable-point switch on, rendering configured, and rendering shown', () => {
    expect(fullRenderReadiness(READY)).toEqual({ ready: true, perDayMs: 36_000_000 });
  });

  it.each([
    ['the Readable-point switch off', { V2_READABLE_POINT: '' }],
    ['no Browser Run token', { CLOUDFLARE_BROWSER_RENDERING_TOKEN: '' }],
    ['no per-check cap', { RENDER_MAX_BROWSER_SECONDS_PER_CHECK: '' }],
    ['no day cap', { RENDER_MAX_BROWSER_SECONDS_PER_DAY: '0' }],
    ['a day cap below one full render (3,200 s)', { RENDER_MAX_BROWSER_SECONDS_PER_DAY: '3199' }],
    ['rendering hidden', { V2_HIDE_FEATURES: 'rendering' }],
  ])('is not ready with %s', (_name, over) => {
    expect(fullRenderReadiness({ ...READY, ...over }).ready).toBe(false);
  });
});

describe('nextUtcMidnight', () => {
  it('is the start of the next UTC day', () => {
    expect(nextUtcMidnight(Date.UTC(2026, 11, 5, 23, 59, 59))).toBe('2026-12-06T00:00:00.000Z');
    expect(nextUtcMidnight(Date.UTC(2026, 11, 31, 0, 0, 0))).toBe('2027-01-01T00:00:00.000Z');
  });
});

describe('fullRenderControl: what the Without-JS page and the site page show', () => {
  const base = {
    limit: 10,
    used: 3,
    ready: true,
    running: false,
    dayRoom: true,
    siteId: 'site-1',
  };

  it('Pro: the control, "up to 500 pages a run", and N of 10 left this month', () => {
    const c = fullRenderControl(base);
    expect(c).toMatchObject({
      kind: 'control',
      title: 'Render every page, up to 500 pages a run',
      left: '7 of 10 left this month',
      disabled: null,
    });
    expect(c.kind === 'control' && c.action).toMatchObject({
      href: '/api/sites/site-1/checks',
      method: 'post',
      fields: { full_render: '1' },
    });
  });

  it('Agency: N of 30', () => {
    expect(fullRenderControl({ ...base, limit: 30, used: 0 })).toMatchObject({
      left: '30 of 30 left this month',
    });
  });

  it('Free: the plan line, never the control', () => {
    const c = fullRenderControl({ ...base, limit: 0, used: 0 });
    expect(c).toEqual({
      kind: 'plan',
      line: 'Pro renders every page, up to 500 pages a run: 10 full renders a month (Agency 30).',
    });
  });

  it.each([
    [
      'the month spent',
      { used: 10 },
      'This month’s full renders are used. They return on the first of next month (UTC).',
    ],
    ['a check running', { running: true }, 'A check of this site is running. Ask once it ends.'],
    [
      'the day’s render time used',
      { dayRoom: false },
      'Today’s render time is used. Full renders start again at 00:00 UTC.',
    ],
    ['rendering not ready', { ready: false }, 'Full renders are not running yet.'],
  ])('disabled, with its reason, when %s', (_name, over, reason) => {
    const c = fullRenderControl({ ...base, ...over });
    expect(c).toMatchObject({ kind: 'control', disabled: reason, action: null });
  });

  it('never shows fewer than none left', () => {
    expect(fullRenderControl({ ...base, used: 12 })).toMatchObject({
      left: '0 of 10 left this month',
    });
  });
});

// The page's read, over PGlite with every migration (the PostgREST stand-in), so the month's count,
// the running check and the day's budget are read from the real tables.
describe('readFullRenderControl over the database', () => {
  let db: import('@electric-sql/pglite').PGlite;
  beforeAll(async () => {
    const { applyAllMigrations, freshDb } = await import('@/__tests__/helpers/pglite-migrations');
    db = await freshDb();
    await applyAllMigrations(db);
  }, 300_000);
  afterAll(async () => {
    await db?.close();
  });

  async function account(tier: 'free' | 'pro' | 'agency') {
    const { person, keptSite, makePaid } = await import('./sites-test-support');
    const p = await person(db, `fr-${tier}`);
    if (tier !== 'free') await makePaid(db, p.accountId, tier);
    const s = await keptSite(db, p.accountId);
    return { accountId: p.accountId, siteId: s.id };
  }
  const read = async (a: { accountId: string; siteId: string }, env = READY) => {
    const { adminOver } = await import('./sites-test-support');
    return readFullRenderControl(adminOver(db), a.accountId, a.siteId, Date.now(), env);
  };

  it('Free: the plan line', async () => {
    expect(await read(await account('free'))).toEqual({
      kind: 'plan',
      line: 'Pro renders every page, up to 500 pages a run: 10 full renders a month (Agency 30).',
    });
  });

  it('Pro: the month’s count read from full_render_uses', async () => {
    const a = await account('pro');
    for (let i = 0; i < 3; i++) {
      await db.query(`select public.take_full_render($1, gen_random_uuid(), 10)`, [a.accountId]);
    }
    expect(await read(a)).toMatchObject({ left: '7 of 10 left this month', disabled: null });
  });

  it('disabled while a check of the site is queued', async () => {
    const a = await account('agency');
    await db.query(
      `insert into public.checks (site_id, status, trigger, grade_version, queued_at, heartbeat_at)
       values ($1, 'queued', 'manual', '2.0.0', now(), now())`,
      [a.siteId],
    );
    expect(await read(a)).toMatchObject({
      left: '30 of 30 left this month',
      disabled: 'A check of this site is running. Ask once it ends.',
    });
  });

  it('disabled when not ready here', async () => {
    expect(await read(await account('pro'), { ...READY, V2_READABLE_POINT: '' })).toMatchObject({
      disabled: 'Full renders are not running yet.',
    });
  });
});
