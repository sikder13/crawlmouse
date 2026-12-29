/** Issue #641: how far back `readEvents` reads on each plan, and that `recordEvent` writes a change once. */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { supabaseLookStore } from '../monitor/look-store';
import { looksWorld, type LooksWorld } from '../monitor/test-support/looks-world';
import { changeFromRow } from '../pipeline/rows';
import { historyStart, readEvents } from './read-events';
import { evidenceAt, quotedLines, recordEvent, type LookEvent } from './record-event';

const NOW = new Date('2026-12-29T12:00:00.000Z');
const DAY_MS = 86_400_000;

let w: LooksWorld;
let lookId: string;
beforeEach(async () => {
  w = await looksWorld();
  lookId = await supabaseLookStore(w.sb).openManual(w.siteId, NOW.toISOString());
}, 120_000);
afterEach(async () => {
  await w?.db.close();
});

const event = (over: Partial<LookEvent> = {}): LookEvent => ({
  siteId: w.siteId,
  lookId,
  source: 'daily_look',
  detectedAt: NOW.toISOString(),
  subject: 'page_state',
  summary: '/a: status 200 → 404',
  where: '/a',
  pagesAffected: 1,
  ua: null,
  cause: null,
  ...over,
});
const at = (ms: number, where: string) =>
  recordEvent(w.sb, event({ detectedAt: new Date(ms).toISOString(), where }));
const read = async () => (await readEvents(w.sb, w.siteId, NOW)).map((c) => c.where);

describe('readEvents', () => {
  it('reads 90 days on Pro: a row at exactly 90 days, and not one older', async () => {
    const edge = NOW.getTime() - 90 * DAY_MS;
    await at(edge, 'at 90 days');
    await at(edge - 1, 'older');
    await at(NOW.getTime(), 'now');
    expect(await read()).toEqual(['now', 'at 90 days']);
  });

  it('reads 12 months on Agency: a row at exactly 12 months, and not one older', async () => {
    await w.tier('agency');
    const edge = Date.parse('2025-12-29T12:00:00.000Z');
    await at(edge, 'at 12 months');
    await at(edge - 1, 'older');
    expect(await read()).toEqual(['at 12 months']);
  });

  it('reads nothing on Free, nor for a site no account keeps', async () => {
    await at(NOW.getTime(), 'now');
    await w.tier('free');
    expect(await read()).toEqual([]);
    await w.tier('pro');
    expect(await read()).toEqual(['now']);
    await w.rows(`update public.sites set account_id = null where id = $1`, [w.siteId]);
    expect(await read()).toEqual([]);
  });
});

describe('historyStart', () => {
  it('counts twelve months back from 29 February to 28 February', () => {
    expect(historyStart('agency', new Date('2028-02-29T08:00:00.000Z'))?.toISOString()).toBe(
      '2027-02-28T08:00:00.000Z',
    );
  });
});

describe('recordEvent', () => {
  it('writes an event once, whatever is recorded again', async () => {
    expect(await recordEvent(w.sb, event())).toBe(true);
    expect(await recordEvent(w.sb, event({ summary: 'said otherwise' }))).toBe(false);
    expect(await recordEvent(w.sb, event({ where: '/b' }))).toBe(true);
    expect(await w.changes()).toHaveLength(2);
  });

  it('keys a robots.txt event on site, crawler, both texts and UTC date, not on its look', async () => {
    const looks = supabaseLookStore(w.sb);
    const [a, b] = ['a'.repeat(64), 'b'.repeat(64)];
    let n = 0;
    /**
     * Seen by a look of its own each time, and at a `where` of its own, which both of the table's
     * unique indexes hold: only the event's id can make it the same one.
     */
    const seen = async (over: Partial<LookEvent> = {}) =>
      recordEvent(
        w.sb,
        event({
          lookId: await looks.openManual(w.siteId, NOW.toISOString()),
          subject: 'crawler_access',
          where: `robots.txt, read ${(n += 1)}`,
          ua: 'GPTBot',
          robots: { from: a, to: b },
          detectedAt: '2026-12-29T00:00:00.000Z',
          ...over,
        }),
      );
    expect(await seen()).toBe(true);
    expect(await seen({ detectedAt: '2026-12-29T23:59:59.999Z' })).toBe(false);
    expect(await seen({ detectedAt: '2026-12-30T00:00:00.000Z' })).toBe(true);
    expect(await seen({ ua: 'ClaudeBot' })).toBe(true);
    expect(await seen({ ua: null })).toBe(true);
    expect(await seen({ robots: { from: b, to: a } })).toBe(true);
    expect(await seen({ robots: { from: a, to: 'c'.repeat(64) } })).toBe(true);
    const [other] = await w.rows(
      `insert into public.sites (account_id, host) values ($1, 'other.lab.crawlmouse.com')
       returning id`,
      [w.accountId],
    );
    expect(await seen({ siteId: other!.id as string })).toBe(true);
    expect(await w.changes()).toHaveLength(6);
  });

  it('refuses a row the readers would refuse, before it is stored', async () => {
    await expect(recordEvent(w.sb, event({ summary: '' }))).rejects.toThrow();
    await expect(recordEvent(w.sb, event({ before: ['x'.repeat(501)] }))).rejects.toThrow();
    expect(await w.changes()).toEqual([]);
  });

  /** The one stored row, as the pages that read `changes` themselves convert it. */
  const stored = async () => {
    const [r] = await w.rows(`select to_jsonb(c) as c from public.changes c`);
    return changeFromRow(r!.c as Record<string, unknown>);
  };

  it('writes evidence, before and after, and both readers give them back', async () => {
    const quoted = {
      evidence: evidenceAt('declared', '/robots.txt'),
      before: ['Disallow: /cart', 'a "quoted", {line}'],
      after: [],
    };
    await recordEvent(w.sb, event(quoted));
    const read = await readEvents(w.sb, w.siteId, NOW);
    expect(read).toHaveLength(1);
    expect(read[0]).toMatchObject(quoted);
    expect(await stored()).toMatchObject(quoted);
  });

  it.each([
    ['omitted', {}],
    ['null', { evidence: null, before: null, after: null }],
  ])('writes a row with none of them when %s, and it reads', async (_what, none) => {
    await recordEvent(w.sb, event(none));
    // SQL nulls, which the columns take, and not JSON ones.
    expect(
      await w.rows(
        `select 1 from public.changes where evidence is null and before is null and after is null`,
      ),
    ).toHaveLength(1);
    const nothing = { evidence: null, before: null, after: null };
    expect(await readEvents(w.sb, w.siteId, NOW)).toMatchObject([nothing]);
    expect(await stored()).toMatchObject(nothing);
  });

  it('reads a row stored without the three columns', async () => {
    await recordEvent(w.sb, event());
    const [r] = await w.rows(
      `select to_jsonb(c) - 'evidence' - 'before' - 'after' as c from public.changes c`,
    );
    expect(changeFromRow(r!.c as Record<string, unknown>).evidence).toBeUndefined();
  });
});

describe('what a row quotes', () => {
  it('is 50 lines at most, of 500 bytes each, and a pointer of 500', () => {
    const lines = quotedLines(Array.from({ length: 60 }, () => 'é'.repeat(400)));
    expect(lines).toHaveLength(50);
    expect(new Set(lines)).toEqual(new Set(['é'.repeat(250)]));
    expect(evidenceAt('simulated', `/${'a'.repeat(600)}`)).toEqual({
      class: 'simulated',
      pointer: `/${'a'.repeat(499)}`,
    });
  });
});
