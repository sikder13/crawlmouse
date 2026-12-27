import { describe, it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { SEGMENT_PREVIEWS } from '../../app/(v2-preview)/v2-preview/_preview/segments';
import { RESULT_PREVIEWS } from '../../app/(v2-preview)/v2-preview/_preview/screens';
import type { ResultView } from '../../lib/v2/view/result';
import { numberWord } from '../../lib/v2/words';
import { JSDOM } from 'jsdom';
import { SEGMENT_VARIANTS, segmentElement } from './_lib/screens';

const RESULT_OF = { 'bad-site': 'bad-site', clean: 'clean', challenged: 'challenged' } as const;
const door = (variant: (typeof SEGMENT_VARIANTS)[number]) =>
  (RESULT_PREVIEWS[RESULT_OF[variant]]() as ResultView).doors[2]!;
const primaries = (html: string) => html.match(/<[^>]*data-v2-primary=""[^>]*>[^<]*/g) ?? [];

describe('Final-Seg-Structure (Site structure), the bad site', () => {
  const html = renderToStaticMarkup(segmentElement('structure', 'bad-site'));

  // The Final-Seg-Structure body lock is retired: the tab is rebuilt to the owner-approved d1/092 pattern
  // (notes 183, 185), whose order the old screen no longer describes. The contract is the r3 block
  // at the end of this file, read from the view data (D1 note 187).

  it('draws the crawl’s map with an accessible name, its legend in a band under it', () => {
    expect(html).toMatch(
      /<svg[^>]*role="img"[^>]*aria-label="Link map of 214 pages: 7 orphan, 5 reachable only through JavaScript\."/,
    );
    expect(html.indexOf('every page crawled, 214 of 214')).toBeGreaterThan(
      html.indexOf('data-v2-map'),
    );
  });
});

describe.each(SEGMENT_VARIANTS)('Site structure, %s', (variant) => {
  const data = SEGMENT_PREVIEWS.structure(variant);
  const d = door(variant);
  const html = renderToStaticMarkup(segmentElement('structure', variant));

  it('has one orange element: the open fix’s copy button, or with none, the next link', () => {
    const p = primaries(html);
    expect(p).toHaveLength(1);
    expect(p[0]).toMatch(
      data.fixes.open.length ? />Copy as a prompt for your coding tool$/ : />Next: Links and pages/,
    );
  });

  it('shows the door’s pill as its headline pill', () => {
    expect(data.headline.pill).toEqual(d.pill);
  });

  it('counts its orphans the same in the headline, the tile, the table and the door', () => {
    const tile = Number(data.tiles.find((t) => t.label === 'Orphan pages')!.value);
    const unlisted = data.orphans.unlisted
      ? Number(/^(\d+) of (\d+)/.exec(data.orphans.unlisted)![2])
      : null;
    expect(unlisted ?? data.orphans.rows.length).toBe(tile);
    if (unlisted !== null) {
      expect(Number(/^(\d+) of/.exec(data.orphans.unlisted!)![1])).toBe(data.orphans.rows.length);
    }
    if (tile > 0) {
      expect(data.headline.title.toLowerCase()).toContain(`${numberWord(tile)} page`);
      expect(d.body.toLowerCase()).toContain(`${numberWord(tile)} orphan`);
    } else {
      expect(d.body).toMatch(/^No orphan pages/);
    }
    expect(data.map?.legend.orphans ?? 0).toBe(tile);
  });

  it('agrees with the door on its pages, nodes and coverage', () => {
    const pages = data.tiles.find((t) => t.label === 'Pages')!.value;
    expect(d.footer).toContain(`Link map, ${pages} nodes`);
    expect('pages' in d.coverage ? d.coverage.pages : null).toEqual(data.coverage);
  });

  it('agrees with the door on the section’s fixes', () => {
    const open = Number(/(\d+) fix(?:es)? open/.exec(d.footer)?.[1] ?? 0);
    const pro = Number(/(\d+) on Pro/.exec(d.footer)?.[1] ?? 0);
    expect(data.fixes.open.length).toBe(open);
    expect(data.fixes.proCount).toBe(pro);
  });
});

describe.each(SEGMENT_VARIANTS)('Site structure to d1/092 (r3), %s', (variant) => {
  const data = SEGMENT_PREVIEWS.structure(variant);
  const doc = new JSDOM(renderToStaticMarkup(segmentElement('structure', variant))).window.document;
  const text = (e: Element | null | undefined) =>
    (e?.textContent ?? '').replace(/\s+/g, ' ').trim();

  it('heads the page with the view’s headline, then the fixes, then the table', () => {
    expect(text(doc.querySelector('main h1'))).toBe(data.headline.title);
    const fix = doc.querySelector('[data-v2-open-fix], [data-v2-pro-fix]');
    const table = doc.querySelector('svg[role="img"], table');
    if (fix && table) expect(fix.compareDocumentPosition(table) & 4).toBe(4);
  });

  it('lists each open fix, then each named Pro fix, in the view’s order', () => {
    const open = [...doc.querySelectorAll('[data-v2-open-fix]')];
    expect(open).toHaveLength(data.fixes.open.length);
    data.fixes.open.forEach((f, i) => expect(text(open[i])).toContain(f.title));
    const pro = [...doc.querySelectorAll('[data-v2-pro-fix]')];
    expect(pro).toHaveLength(data.fixes.pro.length);
    data.fixes.pro.forEach((f, i) => expect(text(pro[i])).toContain(f.title));
  });

  it('draws the indexing checks in the view’s order, each with its status, reading and next step', () => {
    const heading = [...doc.querySelectorAll('h2')].find((h) => text(h) === data.indexing.heading);
    const card = heading?.closest('section');
    expect(text(card)).toContain(data.indexing.sub);
    const rows = [...(card?.querySelectorAll('tbody tr') ?? [])].map(text);
    expect(rows).toHaveLength(data.indexing.rows.length);
    data.indexing.rows.forEach((r, i) => {
      for (const said of [r.name, r.status.label, r.found, r.pages ?? '', r.next ?? '']) {
        expect(rows[i]).toContain(said);
      }
    });
  });

  it('says "Nothing to do." once when each check passes, with no next step column, and else never', () => {
    const { heading, summary } = data.indexing;
    const card = [...doc.querySelectorAll('h2')].find((h) => text(h) === heading)!;
    const said = text(card.closest('section')).split('Nothing to do.').length - 1;
    const headers = [...card.closest('section')!.querySelectorAll('thead th')].map(text);
    expect(said).toBe(summary === null ? 0 : 1);
    expect(headers.includes('Next step')).toBe(summary === null);
    // The clean site is the preview in which each check passes.
    expect(summary !== null).toBe(variant === 'clean');
  });

  it('draws the Pro line only where the frame has an offer, after the table', () => {
    const line = doc.querySelector('[data-v2-pro-line]');
    expect(line !== null).toBe(data.frame.offerHref !== null);
    const table = doc.querySelector('svg[role="img"], table');
    if (line && table) expect(table.compareDocumentPosition(line) & 4).toBe(4);
  });
});
