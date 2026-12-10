import { describe, it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { SEGMENT_PREVIEWS } from '../../app/(v2-preview)/v2-preview/_preview/segments';
import { RESULT_PREVIEWS } from '../../app/(v2-preview)/v2-preview/_preview/screens';
import type { ResultView } from '../../lib/v2/view/result';
import { JSDOM } from 'jsdom';
import { SEGMENT_VARIANTS, segmentElement } from './_lib/screens';

const RESULT_OF = { 'bad-site': 'bad-site', clean: 'clean', challenged: 'challenged' } as const;
const door = (variant: (typeof SEGMENT_VARIANTS)[number]) =>
  (RESULT_PREVIEWS[RESULT_OF[variant]]() as ResultView).doors[1]!;

// The Final-Seg-JS body lock is retired: the tab is rebuilt to the owner-approved d1/092 pattern
// (notes 183, 185), whose order the old screen no longer describes. The contract is the r3 block
// at the end of this file, read from the view data (D1 note 187).

describe.each(SEGMENT_VARIANTS)('Readable without JavaScript, %s', (variant) => {
  const data = SEGMENT_PREVIEWS.nojs(variant);
  const d = door(variant);
  const html = renderToStaticMarkup(segmentElement('nojs', variant));

  it('has one orange element: the open fix’s copy button, or the next link without one', () => {
    const primaries = html.match(/<[^>]*data-v2-primary=""[^>]*>[^<]*/g) ?? [];
    expect(primaries).toHaveLength(1);
    expect(primaries[0]).toMatch(
      data.fixes.open.length ? />Copy as a prompt for your coding tool$/ : />Next: Site structure/,
    );
  });

  it('shows the door’s share in its pill and its first tile', () => {
    const share = /^(\d+)% of text$/.exec(d.pill.label)![1];
    expect(data.headline.pill).toEqual({ state: d.pill.state, label: `${share}% site-wide` });
    expect(data.tiles[0]).toEqual({
      label: 'Text without JavaScript, site',
      value: `${share}%`,
      note: null,
    });
  });

  it('counts the measured pages in its tile, its record line and its rows alike', () => {
    const tile = data.tiles.find((t) => t.label === 'Pages measured')!;
    const [sampled] = tile.value.split(' of ');
    if (data.recordLine) {
      expect(data.recordLine).toBe(
        `${data.rows.length} of the ${sampled} measured pages are in this record.`,
      );
    } else {
      expect(String(data.rows.length)).toBe(sampled);
    }
  });

  it('agrees with the door on the section’s fixes and its coverage line', () => {
    const open = Number(/(\d+) fix(?:es)? open/.exec(d.footer)?.[1] ?? 0);
    const pro = Number(/(\d+) on Pro/.exec(d.footer)?.[1] ?? 0);
    expect(data.fixes.open.length).toBe(open);
    expect(data.fixes.proCount).toBe(pro);
    expect('pages' in d.coverage ? d.coverage.pages : null).toEqual(data.coverage);
  });
});

describe('Readable without JavaScript, challenged: no measured page in the record', () => {
  it('draws no empty table, and says how many of the measured pages the record holds', () => {
    const html = renderToStaticMarkup(segmentElement('nojs', 'challenged'));
    expect(html).not.toContain('<table');
    expect(html).toContain('0 of the 12 measured pages are in this record.');
  });
});

describe.each(SEGMENT_VARIANTS)('Readable without JavaScript to d1/092 (r3), %s', (variant) => {
  const data = SEGMENT_PREVIEWS.nojs(variant);
  const doc = new JSDOM(renderToStaticMarkup(segmentElement('nojs', variant))).window.document;
  const text = (e: Element | null | undefined) =>
    (e?.textContent ?? '').replace(/\s+/g, ' ').trim();

  it('heads the page with the view’s headline, then the fixes, then the table', () => {
    expect(text(doc.querySelector('main h1'))).toBe(data.headline.title);
    const fix = doc.querySelector('[data-v2-open-fix], [data-v2-pro-fix]');
    const table = doc.querySelector('table');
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

  it('draws the Pro line only where the frame has an offer, after the table', () => {
    const line = doc.querySelector('[data-v2-pro-line]');
    expect(line !== null).toBe(data.frame.offerHref !== null);
    const table = doc.querySelector('table');
    if (line && table) expect(table.compareDocumentPosition(line) & 4).toBe(4);
  });
});
