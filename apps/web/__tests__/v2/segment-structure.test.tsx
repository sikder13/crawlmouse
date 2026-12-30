import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { StructureScreen } from '../../components/v2/screens/segment/StructureScreen';
import own from '../../components/v2/screens/segment/StructureScreen.module.css';
import { fixture } from '../../lib/v2/fixtures';
import { CHECKS } from '../../lib/v2/recordings';
import { indexingView } from '../../lib/v2/view/segment/indexing';
import { WEB_ROOT } from './_lib/tokens-css';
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

describe('the orphan table on a phone (#608)', () => {
  const doc = new JSDOM(renderToStaticMarkup(segmentElement('structure', 'bad-site'))).window
    .document;
  const table = doc.querySelector('table[aria-label="Orphan pages"]')!;

  it('names each value for its column beside it, and keeps the table’s roles', () => {
    const headers = [...table.querySelectorAll('th')].map((th) => th.textContent);
    const row = table.querySelector('tbody tr')!;
    expect(row.getAttribute('role')).toBe('row');
    const cells = [...row.querySelectorAll('td')];
    expect(cells).toHaveLength(headers.length);
    cells.slice(1).forEach((td, i) => {
      const cell = td.firstElementChild!;
      expect(cell.className).toBe(own.orphanCell);
      expect(cell.getAttribute('data-label')).toBe(headers[i + 1]);
    });
  });

  it('keeps the column names out of the row’s text: they are drawn by the stylesheet', () => {
    const { rows } = SEGMENT_PREVIEWS.structure('bad-site').orphans;
    expect(rows.length).toBeGreaterThan(0);
    const drawn = [...table.querySelectorAll('tbody tr')].map((tr) =>
      [...tr.querySelectorAll('td')].map((td) => td.textContent),
    );
    expect(drawn).toEqual(
      rows.map((r) =>
        [r.page, r.linksIn, r.foundVia, r.parent, r.reading, r.lastChanged].map(String),
      ),
    );
    const css = readFileSync(
      join(WEB_ROOT, 'components/v2/screens/segment/StructureScreen.module.css'),
      'utf8',
    );
    expect(css.slice(css.indexOf('@media (max-width: 760px)'))).toMatch(
      /\.orphanCell::before \{\s*content: attr\(data-label\);/,
    );
  });

  it('stacks a row’s cells at 760px and below, so no column runs past the card', () => {
    expect(table.parentElement!.className.split(' ')).toContain(own.stacked);
    const css = readFileSync(
      join(WEB_ROOT, 'components/v2/screens/segment/StructureScreen.module.css'),
      'utf8',
    );
    const phone = css.slice(css.indexOf('@media (max-width: 760px)'));
    expect(phone).toMatch(
      /\.stacked table tbody tr \{\s*display: grid;\s*grid-template-columns: minmax\(0, 1fr\);/,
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

describe('the indexing table when the sitemap leaves pages out (issue #532)', () => {
  const HOST = 'https://example-outfitter.com';
  const d = fixture('bad-site');
  const check = d.checks.find((c) => c.id === CHECKS.badFirstAudit)!;
  const sound = d.page_results.find((p) => p.url === `${HOST}/collections/tents`)!;
  // 3 of 15 in the sitemap: ten of the twelve left out are shown, two are behind the disclosure.
  const pages = Array.from({ length: 15 }, (_, i) => ({
    ...sound,
    url: `${HOST}/page-${i}?v=1`,
    found_via: i < 3 ? ('sitemap' as const) : ('link' as const),
  }));
  const data = { ...SEGMENT_PREVIEWS.structure('bad-site'), indexing: indexingView(check, pages) };
  const { document } = new JSDOM(renderToStaticMarkup(<StructureScreen data={data} />)).window;
  const rows = [...document.querySelectorAll('tbody tr')].slice(-data.indexing.rows.length);
  const rowOf = (key: string) => rows[data.indexing.rows.findIndex((r) => r.key === key)]!;

  it('labels the sitemap row "worth checking", with the warning shape and not the failure one', () => {
    const pill = rowOf('sitemap').querySelector('[data-v2-pill]')!;
    expect(pill.getAttribute('data-v2-pill')).toBe('warn');
    expect(pill.lastChild!.textContent).toBe('worth checking');
  });

  it('links each page left out to that page, those behind the disclosure too', () => {
    const items = [...rowOf('sitemap').querySelectorAll('li')];
    expect(items).toHaveLength(12);
    items.forEach((li, i) => {
      const a = li.querySelector('a');
      expect(a?.getAttribute('href')).toBe(`${HOST}/page-${i + 3}?v=1`);
      expect(li.textContent).toBe(`/page-${i + 3}?v=1`);
      expect(a?.textContent).toBe(li.textContent);
    });
    expect(rowOf('sitemap').querySelectorAll('details li a')).toHaveLength(2);
  });

  it('draws no "Next step" label and no dash on a phone in a row with no next step', () => {
    const passing = data.indexing.rows.filter((r) => r.next === null);
    expect(passing.length).toBeGreaterThan(0);
    for (const r of data.indexing.rows) {
      const cell = rowOf(r.key).querySelector('td:last-child')!;
      if (r.next !== null) {
        expect(cell.textContent, r.key).toBe(`Next step${r.next}`);
        continue;
      }
      // The dash alone, in the element the phone block takes out of the layout.
      expect(cell.textContent, r.key).toBe('—');
      expect(cell.children, r.key).toHaveLength(1);
      expect(cell.firstElementChild!.className, r.key).toBe(own.noNext);
    }
    const css = readFileSync(
      join(WEB_ROOT, 'components/v2/screens/segment/StructureScreen.module.css'),
      'utf8',
    );
    const phone = css.slice(css.indexOf('@media (max-width: 760px)'));
    expect(phone).toMatch(/\.indexing \.noNext \{\s*display: none;\s*\}/);
  });
});

it('the 214-page preview says robots.txt was read on "214 of 214 pages read"', () => {
  const html = renderToStaticMarkup(segmentElement('structure', 'bad-site'));
  expect(html).toContain('robots.txt allows Bingbot and Googlebot on 214 of 214 pages read.');
  expect(html).not.toContain('content and sitemap page');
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

  it('promises only the weekly re-run in the Pro line (issue #624)', () => {
    expect(text(doc.querySelector('[data-v2-pro-line]'))).toBe(
      'A new page often goes live with nothing linking to it. Pro re-runs the audit weekly and emails you when one appears.',
    );
  });
});
