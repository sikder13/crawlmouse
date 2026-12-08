/**
 * CTO notes 109 and 110: the Without-JS page and the Result's Without-JS door state what the check
 * measured for text without JavaScript, not the sample tested as the AI crawlers.
 *
 * At the Readable-point grade version the two differ: the render step measures its own sample (or
 * every graded page, after a full render), and the crawler tests run on `coverage.pages_sampled`.
 * Production, check c2c5ddb9 (nahltech.com, full render): 62 page results with a measurement,
 * `without_js.readable.measured_pages` 62, `coverage.pages_sampled` 23; the page read "23 of 62".
 *
 * The shape here is that one, on the bad site's first audit: 21 pages found, 16 graded, 5 of them in
 * the crawler sample, 12 (and then all 16) measured without JavaScript across 4 groups (3 in one case).
 */
import { describe, expect, it } from 'vitest';
import type { Check, FixtureDataset } from '@crawlmouse/types/v2';
import { resultView } from '../result';
import { nojsView } from './nojs';
import { asFirstSeen, edited } from './test-helpers';

const NO_MAP = { nodes: [], positions: {} };

/**
 * The bad site's first audit, with `measured` of its 16 pages measured and `readable` recorded,
 * across `groups` of its 4 Readable groups.
 */
function shaped(measured: number, groups = 4) {
  return edited('bad-site', (c: Check, d: FixtureDataset) => {
    const rows = d.page_results.filter((p) => p.check_id === c.id);
    expect(rows).toHaveLength(16);
    const sampled = rows.filter((p) => p.sampled);
    expect(sampled).toHaveLength(5);
    const shape = sampled[0]!.without_js!;
    // The sampled pages stay measured; the rest of the first `measured` are measured as well.
    const unsampled = rows.filter((p) => !p.sampled);
    for (const p of unsampled.slice(0, measured - sampled.length)) p.without_js = { ...shape };
    for (const p of unsampled.slice(measured - sampled.length)) p.without_js = null;
    // More pages found than graded, so no count can stand in for the graded total (mutation G).
    c.coverage!.pages_discovered = 21;
    c.coverage!.pages_crawled = 16;
    c.coverage!.pages_sampled = 5;
    c.without_js!.readable = {
      measured_pages: measured,
      graded_pages: 16,
      groups_measured: groups,
      groups_total: 4,
      covered_pages: 16,
      below_floor: { coverage: false, renders: false, large_group: false },
      large_groups: [],
    };
  });
}

const nojs = (s: ReturnType<typeof shaped>) =>
  nojsView(s.d, s.id, { asFirstSeen: asFirstSeen('bad-site') });
const door = (s: ReturnType<typeof shaped>) =>
  resultView(s.d, s.id, { map: NO_MAP, asFirstSeen: true }).doors.find(
    (x) => x.title === 'Readable without JavaScript',
  )!;
const tile = (v: ReturnType<typeof nojs>) => v.tiles.find((t) => t.label === 'Pages measured')!;

describe('the Without-JS counts come from what was measured without JavaScript (notes 109, 110)', () => {
  it('a sample of 12 of 16, with 5 crawler-tested: the page and the door say 12, never 5', () => {
    const s = shaped(12);
    const v = nojs(s);
    expect(tile(v).value).toBe('12 of 16');
    expect(v.coverage).toEqual({ tested: 12, total: 16, groups: 4 });
    expect(v.rows).toHaveLength(12);
    expect(v.recordLine).toBeNull();
    expect(v.measuredSet).toBe(
      '12 of the 16 graded pages were measured without JavaScript, across 4 of 4 groups; every page, up to 500 pages a run, with Pro (10 full renders a month; Agency 30).',
    );
    const d = door(s);
    expect(d.coverage).toEqual({ pages: { tested: 12, total: 16, groups: 4 } });
    expect(d.footer).toMatch(/^Every page measured with Pro · /);
  });

  it('after a full render, 16 of 16: every graded page, and no offer to measure every page', () => {
    const s = shaped(16);
    const v = nojs(s);
    expect(tile(v).value).toBe('16 of 16');
    expect(v.coverage).toEqual({ tested: 16, total: 16, groups: 4 });
    expect(v.rows).toHaveLength(16);
    expect(v.measuredSet).toBe('Every graded page was measured without JavaScript: 16 of 16.');
    const d = door(s);
    expect(d.coverage).toEqual({ pages: { tested: 16, total: 16, groups: 4 } });
    expect(d.footer).not.toContain('Every page measured with Pro');
  });

  it('names the measured pages in the record line when the record holds fewer than were measured', () => {
    const s = shaped(12);
    s.check.without_js!.readable!.measured_pages = 14;
    expect(nojs(s).recordLine).toBe('12 of the 14 measured pages are in this record.');
  });

  it('a check with no Readable record (grade 2.0.0, where the measured pages were the crawler sample) reads as before', () => {
    const { d, id } = edited('bad-site');
    const v = nojsView(d, id, { asFirstSeen: asFirstSeen('bad-site') });
    expect(tile(v).value).toBe('50 of 214');
    expect(v.measuredSet).toBe(
      '50 pages (at most 50), chosen across every template, measured without JavaScript; every page, up to 500 pages a run, with Pro (10 full renders a month; Agency 30).',
    );
    expect(v.coverage.tested).toBe(50);
    expect(v.rows).toHaveLength(5);
    expect(v.recordLine).toBe('5 of the 50 measured pages are in this record.');
  });
  it('across 3 of 4 groups: the sentence and the coverage say 3 of 4, not 4 of 4 or 3 of 3', () => {
    const s = shaped(12, 3);
    const v = nojs(s);
    expect(v.measuredSet).toBe(
      '12 of the 16 graded pages were measured without JavaScript, across 3 of 4 groups; every page, up to 500 pages a run, with Pro (10 full renders a month; Agency 30).',
    );
    expect(v.coverage).toEqual({ tested: 12, total: 16, groups: 3 });
    expect(door(s).coverage).toEqual({ pages: { tested: 12, total: 16, groups: 3 } });
  });

  it("the door's headline reads every measured page: a shell outside the crawler sample names its template", () => {
    // /collections/sleep is not in the crawler sample (the sampled collection page, /collections/tents,
    // reads 88%) and no AI crawler reads the collection template thin. Measured without JavaScript it
    // is an empty shell, so the collection template is thin by its measured pages, and the door names
    // it beside the product template the crawlers read thin. Read from the sample alone, the door
    // would name the product template only.
    const s = shaped(12);
    const sleep = s.d.page_results.find(
      (p) => p.check_id === s.id && p.url === 'https://example-outfitter.com/collections/sleep',
    )!;
    expect(sleep.sampled).toBe(false);
    sleep.without_js = { ...sleep.without_js!, state: 'empty_shell', text_share: 0.07 };
    const sampledCollections = s.d.page_results.filter(
      (p) => p.check_id === s.id && p.sampled && p.template_key === '/collections/{slug}',
    );
    expect(sampledCollections.map((p) => p.without_js!.state)).toEqual(['readable']);
    // The range is the measured pages of the two thin templates: /collections/sleep 7%, the
    // homepage's 94% copied onto the other unsampled pages measured here, the sampled products 11-12%
    // and /collections/tents 88%; lowest 7, highest 94.
    expect(door(s).body).toBe(
      'Your collection and product templates keep 7–94% of their text without JavaScript. Homepage and blog are fine.',
    );
  });
});
