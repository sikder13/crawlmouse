/** Issue #641: how far back `readEvents` reads on each plan, and that `recordEvent` writes a change once. */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { supabaseLookStore } from '../monitor/look-store';
import { looksWorld, type LooksWorld } from '../monitor/test-support/looks-world';
import { historyStart, readEvents } from './read-events';
import { recordEvent, type LookEvent } from './record-event';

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

  it('refuses a row the readers would refuse, before it is stored', async () => {
    await expect(recordEvent(w.sb, event({ summary: '' }))).rejects.toThrow();
    expect(await w.changes()).toEqual([]);
  });
});
