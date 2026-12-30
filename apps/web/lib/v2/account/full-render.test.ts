import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import {
  fullRenderControl,
  fullRenderReadiness,
  nextUtcMidnight,
  readFullRenderControl,
} from './full-render';
import { FULL_RENDER_COPY, fullRenderNote, NOT_RENDERED_WORDS } from './full-render-view';
import { lastRender } from './full-render';
import type { SupabaseClient } from '@supabase/supabase-js';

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

const readable = (measured: number, graded: number) => ({
  measured_pages: measured,
  graded_pages: graded,
  groups_measured: 1,
  groups_total: 1,
  covered_pages: graded,
  below_floor: { coverage: false, renders: false, large_group: false },
  large_groups: [],
});

describe('fullRenderControl after a check (CTO note 103)', () => {
  const base = { limit: 10, used: 3, ready: true, running: false, dayRoom: true, siteId: 'site-1' };

  it('the last check measured every graded page: it says so and offers no button (healthy.lab)', () => {
    const c = fullRenderControl({ ...base, last: { readable: readable(25, 25) } });
    expect(c).toMatchObject({
      kind: 'control',
      action: null,
      disabled: 'Every graded page is already rendered: the last check measured all 25.',
    });
  });

  it('a page left unmeasured: the button stays (nahltech.com, 25 of 62)', () => {
    const c = fullRenderControl({ ...base, last: { readable: readable(25, 62) } });
    expect(c).toMatchObject({ disabled: null, note: null });
    expect(c.kind === 'control' && c.action).not.toBeNull();
  });

  it('no record, or a site with no graded page: the button stays', () => {
    for (const last of [null, undefined, {}, { readable: readable(0, 0) }]) {
      const c = fullRenderControl({ ...base, last });
      expect(c).toMatchObject({ disabled: null, note: null });
    }
  });

  it('not ready outranks covered; covered outranks a spent month', () => {
    const last = { readable: readable(5, 5) };
    expect(fullRenderControl({ ...base, ready: false, last })).toMatchObject({
      disabled: 'Full renders are not running yet.',
    });
    expect(fullRenderControl({ ...base, used: 10, last })).toMatchObject({
      disabled: 'Every graded page is already rendered: the last check measured all 5.',
    });
  });

  it('a full render that read none of its pages: told, with the reason and the use given back', () => {
    const full_render = {
      planned: 37,
      rendered: 0,
      not_rendered: [{ reason: 'measure_failed', pages: 37 }],
    };
    const c = fullRenderControl({ ...base, last: { full_render, readable: readable(25, 62) } });
    expect(c).toMatchObject({
      note: 'The full render could not read 37 of 37 pages: 37 could not be measured. It was given back, so it does not count against this month.',
    });
  });

  it('some read: the count and every reason, most first, and no give-back', () => {
    expect(
      fullRenderNote({
        planned: 10,
        rendered: 7,
        not_rendered: [
          { reason: 'challenged', pages: 2 },
          { reason: 'out_of_time', pages: 1 },
        ],
      }),
    ).toBe(
      'The full render could not read 3 of 10 pages: 2 showed a challenge page, 1 ran out of time.',
    );
  });

  it('groups the thousands of every page count', () => {
    expect(
      fullRenderNote({
        planned: 12901,
        rendered: 11000,
        not_rendered: [{ reason: 'out_of_time', pages: 1901 }],
      }),
    ).toBe('The full render could not read 1,901 of 12,901 pages: 1,901 ran out of time.');
    expect(FULL_RENDER_COPY.covered(2000)).toBe(
      'Every graded page is already rendered: the last check measured all 2,000.',
    );
  });

  it('all read, and nothing left to read', () => {
    expect(fullRenderNote({ planned: 1, rendered: 1, not_rendered: [] })).toBe(
      'The last full render rendered 1 page more.',
    );
    expect(fullRenderNote({ planned: 0, rendered: 0, not_rendered: [] })).toBe(
      'The last full render had no page left to render: the check’s sample already held every graded page.',
    );
  });

  it('a failed full render (note 116): it failed, and the use was given back; never "no page left"', () => {
    expect(
      fullRenderNote({
        planned: 37,
        rendered: 0,
        not_rendered: [{ reason: 'phase_threw', pages: 37 }],
        failed: true,
      }),
    ).toBe(
      'The last full render failed before any of its 37 pages reached the check. It was given back, so it does not count against this month.',
    );
    expect(fullRenderNote({ planned: 0, rendered: 0, not_rendered: [], failed: true })).toBe(
      'The last full render failed. It was given back, so it does not count against this month.',
    );
  });

  it('names each reason the record holds and no other, for every reason (sweep)', () => {
    const all = Object.keys(NOT_RENDERED_WORDS);
    for (const reason of all) {
      const note = fullRenderNote({
        planned: 2,
        rendered: 1,
        not_rendered: [{ reason, pages: 1 }],
      });
      expect(note).toContain(`1 ${NOT_RENDERED_WORDS[reason as keyof typeof NOT_RENDERED_WORDS]}`);
      for (const other of all) {
        const words = NOT_RENDERED_WORDS[other as keyof typeof NOT_RENDERED_WORDS];
        if (words !== NOT_RENDERED_WORDS[reason as keyof typeof NOT_RENDERED_WORDS]) {
          expect(note).not.toContain(words);
        }
      }
    }
  });

  it('a reason this build does not know is shown as recorded, a prototype key included', () => {
    for (const reason of ['new_reason', '__proto__', 'constructor', 'toString']) {
      expect(
        fullRenderNote({ planned: 1, rendered: 0, not_rendered: [{ reason, pages: 1 }] }),
      ).toBe(
        `The full render could not read 1 of 1 page: 1 ${reason}. It was given back, so it does not count against this month.`,
      );
    }
  });
});

describe('lastRender: the site’s last ended check’s render record', () => {
  /** A client that records the query and answers `row`. */
  const over = (row: unknown) => {
    const calls: unknown[][] = [];
    const chain: Record<string, (...a: unknown[]) => unknown> = {};
    for (const m of ['select', 'eq', 'in', 'order', 'limit']) {
      chain[m] = (...a: unknown[]) => {
        calls.push([m, ...a]);
        return chain;
      };
    }
    chain.maybeSingle = async () => ({ data: row, error: null });
    const sb = {
      from: (t: string) => (calls.push(['from', t]), chain),
    } as unknown as SupabaseClient;
    return { sb, calls };
  };
  const full = {
    planned: 37,
    rendered: 0,
    not_rendered: [{ reason: 'measure_failed', pages: 37 }],
  };

  it('reads the newest finished or partial check of the site', async () => {
    const { sb, calls } = over({
      without_js: { site_text_share: 1, readable: readable(25, 62), full_render: full },
    });
    expect(await lastRender(sb, 'site-1')).toEqual({
      readable: readable(25, 62),
      full_render: full,
    });
    expect(calls).toEqual([
      ['from', 'checks'],
      ['select', 'without_js'],
      ['eq', 'site_id', 'site-1'],
      ['in', 'status', ['finished', 'partial']],
      ['order', 'finished_at', { ascending: false }],
      ['limit', 1],
    ]);
  });

  it('none when the site has no ended check, or it rendered nothing', async () => {
    expect(await lastRender(over(null).sb, 's')).toBeNull();
    expect(await lastRender(over({ without_js: null }).sb, 's')).toBeNull();
    expect(await lastRender(over({ without_js: { site_text_share: 0.5 } }).sb, 's')).toEqual({});
  });

  it('a record that is not the stored shape is left out, not shown', async () => {
    const bad = { ...full, rendered: 5 };
    expect(
      await lastRender(over({ without_js: { site_text_share: 1, full_render: bad } }).sb, 's'),
    ).toBeNull();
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
