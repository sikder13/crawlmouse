import fc from 'fast-check';
import { JSDOM } from 'jsdom';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { PREVIEWS } from '../../../../app/(v2-preview)/v2-preview/_preview/registry';
import {
  PROOF_PREVIEWS,
  proofPreview,
  type ProofPreview,
} from '../../../../app/(v2-preview)/v2-preview/_preview/proof';
import { CC31_PROOF_ELEMENTS } from '../../../../__tests__/v2/_lib/screens';
import { PROOF_COPY, PROOF_LABELS } from '../../../../lib/v2/copy/proof';
import { fixture } from '../../../../lib/v2/fixtures';
import { withClientSections } from '../../../../lib/v2/reports/client-report-doc';
import { baselineDoc, compareDoc } from '../../../../lib/v2/reports/generate-doc';
import {
  docStrings,
  type DocBlock,
  type DocSide,
  type ReportDoc,
} from '../../../../lib/v2/reports/generate';
import { proofView } from '../../../../lib/v2/view/proof';
import { ProofScreen } from './ProofScreen';

// The proof page (CC-31 D6b): it shows what its document holds and adds nothing. The rendered
// markup is parsed with jsdom, so a "text" below is a text node as a browser would build it.

const render = (doc: ReportDoc) => renderToStaticMarkup(<ProofScreen data={proofView(doc)} />);

function textNodes(html: string): string[] {
  const { document, NodeFilter } = new JSDOM(`<!doctype html><body>${html}</body>`).window;
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  const out: string[] = [];
  for (let n = walker.nextNode(); n; n = walker.nextNode()) out.push(n.nodeValue ?? '');
  return out;
}

/** A string as an HTML parser hands it back: a carriage return reads as a line feed. */
const parsed = (s: string) => s.replace(/\r\n?/g, '\n');

const text = fc.oneof(
  fc.string({ maxLength: 40 }),
  fc.string({ unit: 'grapheme', maxLength: 20 }),
  fc.constantFrom('', ' ', '<b>bold</b>', '&amp;', '"quoted"', 'A', '97', 'Before', '\r\n'),
);
const side: fc.Arbitrary<DocSide> = fc.record({
  label: text,
  date: text,
  value: text,
  evidence: fc.array(text, { maxLength: 3 }),
});
const block: fc.Arbitrary<DocBlock> = fc.oneof(
  fc.record({ type: fc.constant('text' as const), text }),
  fc.record({
    type: fc.constant('facts' as const),
    rows: fc.array(fc.record({ label: text, value: text }), { maxLength: 3 }),
  }),
  fc.record({
    type: fc.constant('table' as const),
    caption: text,
    columns: fc.array(text, { maxLength: 4 }),
    rows: fc.array(fc.array(text, { maxLength: 5 }), { maxLength: 3 }),
  }),
  fc.record({ type: fc.constant('pair' as const), title: text, before: side, after: side }),
);
const docs: fc.Arbitrary<ReportDoc> = fc.record({
  cover: fc.option(
    fc.record({
      title: text,
      rows: fc.array(fc.record({ label: text, value: text }), { maxLength: 3 }),
    }),
    { nil: undefined },
  ),
  title: text,
  lines: fc.array(text, { maxLength: 3 }),
  sections: fc.array(fc.record({ heading: text, blocks: fc.array(block, { maxLength: 4 }) }), {
    maxLength: 3,
  }),
  notMeasured: fc.array(text, { maxLength: 3 }),
  footer: fc.record({
    text,
    href: fc.constantFrom('https://crawlmouse.com/', 'javascript:alert(1)', '', '/x'),
  }),
});

/** How many times each string occurs. */
function counts(strings: string[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const s of strings) m.set(s, (m.get(s) ?? 0) + 1);
  return m;
}

describe('the proof page shows its document and nothing else', () => {
  it('every text node is a string of the document, or one of the page’s labels', () => {
    fc.assert(
      fc.property(docs, (doc) => {
        const allowed = new Set([...docStrings(doc).map(parsed), ...PROOF_LABELS]);
        for (const node of textNodes(render(doc))) {
          expect(allowed.has(node), JSON.stringify(node)).toBe(true);
        }
      }),
      { numRuns: 150 },
    );
  });

  it('every string of the document that is not empty is on the page, as often as the document holds it', () => {
    fc.assert(
      fc.property(docs, (doc) => {
        const drawn = counts(textNodes(render(doc)));
        // The footer's address is the link's target, not text.
        const held = docStrings(doc).slice(0, -1).map(parsed);
        for (const [s, n] of counts(held.filter((x) => x !== ''))) {
          expect(drawn.get(s) ?? 0, JSON.stringify(s)).toBeGreaterThanOrEqual(n);
        }
      }),
      { numRuns: 150 },
    );
  });

  it('the property test’s reader sees a literal the component would add (anti-vacuity)', () => {
    expect(textNodes('<main><p>Grade A</p><span> </span><i>x &amp; y</i></main>')).toEqual([
      'Grade A',
      ' ',
      'x & y',
    ]);
  });

  it('a string that looks like markup is text, not an element', () => {
    const html = render({
      title: '<img src=x onerror=alert(1)>',
      lines: [],
      sections: [],
      notMeasured: [],
      footer: { text: 'f', href: 'https://crawlmouse.com/' },
    });
    expect(html).not.toContain('<img');
    expect(textNodes(html)).toContain('<img src=x onerror=alert(1)>');
  });
});

describe('the proof page’s layout', () => {
  const doc: ReportDoc = {
    title: 'T',
    lines: ['site', 'when'],
    sections: [
      {
        heading: 'H',
        blocks: [
          {
            type: 'pair',
            title: 'P',
            before: { label: 'Earlier', date: 'd1', value: 'v1', evidence: ['e1'] },
            after: { label: '', date: 'd2', value: 'v2', evidence: [] },
          },
          { type: 'table', caption: '', columns: ['c1'], rows: [['a', 'b'], []] },
        ],
      },
    ],
    notMeasured: ['n1'],
    footer: { text: 'Checked with Crawlmouse · Fri 30 Oct', href: 'https://crawlmouse.com/' },
  };
  const html = render(doc);

  it('draws a pair as two sides in document order, each with its own date, value and evidence', () => {
    const sides = [...html.matchAll(/<div[^>]*data-v2-proof-side=""[^>]*>(.*?)<\/div>/g)].map((m) =>
      textNodes(m[1]!),
    );
    expect(sides).toEqual([
      ['Earlier', 'd1', 'v1', 'e1'],
      [PROOF_COPY.after, 'd2', 'v2'],
    ]);
  });

  it('heads the not-measured list with the page’s label, and leaves the section out when the list is empty', () => {
    expect(html).toMatch(/<h2[^>]*>Not measured<\/h2><ul[^>]*><li>n1<\/li><\/ul>/);
    expect(render({ ...doc, notMeasured: [] })).not.toContain(PROOF_COPY.notMeasured);
  });

  it('keeps every cell of a row longer than its header, and names the table by its section', () => {
    expect(html).toMatch(/<table[^>]*aria-label="H"/);
    expect(textNodes(html.slice(html.indexOf('<table'), html.indexOf('</table>')))).toEqual([
      'c1',
      'a',
      'b',
    ]);
    expect(html.match(/<th scope="col"/g)).toHaveLength(2);
  });

  it('gives each table row a header, its first cell, where each row has a first cell to name it', () => {
    const tableOf = (rows: string[][]) => {
      const out = render({
        ...doc,
        sections: [
          { heading: 'H', blocks: [{ type: 'table', caption: '', columns: ['c1', 'c2'], rows }] },
        ],
      });
      return out.slice(out.indexOf('<tbody'), out.indexOf('</tbody>'));
    };
    const named = tableOf([
      ['Technical SEO', 'A'],
      ['AI readability', 'B'],
    ]);
    expect([...named.matchAll(/<th scope="row"[^>]*>(.*?)<\/th>/g)].map((m) => m[1])).toEqual([
      'Technical SEO',
      'AI readability',
    ]);
    expect(named.match(/<td/g)).toHaveLength(2);
    // The layout document's table has a row with no cell: no cell of it is made an empty header.
    const body = html.slice(html.indexOf('<tbody'), html.indexOf('</tbody>'));
    expect(body).not.toContain('<th');
    expect(
      tableOf([
        ['a', 'b'],
        [' ', 'c'],
      ]),
    ).not.toContain('<th');
  });

  it('ends with the document’s one line, linking the address the document gives', () => {
    expect(html).toMatch(
      /<footer[^>]*><a href="https:\/\/crawlmouse\.com\/">Checked with Crawlmouse · Fri 30 Oct<\/a><\/footer>/,
    );
  });

  it('links nothing for an address that is not https', () => {
    for (const href of [
      'javascript:alert(1)',
      'http://crawlmouse.com/',
      '/x',
      '',
      'data:text/html,x',
    ]) {
      const out = render({ ...doc, footer: { text: 'f', href } });
      expect(out, href).not.toContain('<a ');
      expect(out).toMatch(/<footer[^>]*><span>f<\/span><\/footer>/);
    }
  });

  it('has no action: no form, button, input or orange element, and one link', () => {
    expect(html).not.toMatch(/<form|<button|<input|<select|data-v2-primary/);
    expect(html.match(/<a /g)).toHaveLength(1);
  });

  it('has one h1, the title', () => {
    expect(html.match(/<h1[^>]*>(.*?)<\/h1>/g)).toEqual([expect.stringContaining('>T</h1>')]);
  });
});

describe('the heading order', () => {
  /** The level of each heading on the page, in document order. */
  const levels = (html: string) => [...html.matchAll(/<h([1-6])[\s>]/g)].map((m) => Number(m[1]));
  const pair: DocBlock = {
    type: 'pair',
    title: 'P',
    before: { label: 'B', date: 'd', value: 'v', evidence: [] },
    after: { label: 'A', date: 'd', value: 'v', evidence: [] },
  };
  const base: ReportDoc = {
    title: 'T',
    lines: [],
    sections: [],
    notMeasured: [],
    footer: { text: 'f', href: '' },
  };

  it('a pair under a section’s heading is an h3; in a section with no heading it is an h2, not a gap', () => {
    expect(levels(render({ ...base, sections: [{ heading: 'S', blocks: [pair] }] }))).toEqual([
      1, 2, 3,
    ]);
    expect(levels(render({ ...base, sections: [{ heading: '', blocks: [pair] }] }))).toEqual([
      1, 2,
    ]);
    // A section with a heading after one without: each pair follows its own section.
    expect(
      levels(
        render({
          ...base,
          sections: [
            { heading: '', blocks: [pair] },
            { heading: 'S', blocks: [pair, pair] },
          ],
          notMeasured: ['n'],
        }),
      ),
    ).toEqual([1, 2, 2, 3, 3, 2]);
  });

  it('no heading is more than one level below the one before it, for any document (property)', () => {
    fc.assert(
      fc.property(docs, (doc) => {
        const seen = levels(render(doc));
        expect(seen[0]).toBe(1);
        seen.forEach((level, i) => {
          if (i > 0) expect(level - seen[i - 1]!).toBeLessThanOrEqual(1);
        });
      }),
    );
  });
});

describe('the previews', () => {
  const entries = PREVIEWS.filter((p) => /\/screens\/proof(\/|$)/.test(p.path));

  it('has an element and a page’s document for each preview the registry lists, each with no orange element', () => {
    expect(Object.keys(CC31_PROOF_ELEMENTS).sort()).toEqual(entries.map((p) => p.path).sort());
    expect(Object.keys(PROOF_PREVIEWS).sort()).toEqual(entries.map((p) => p.path).sort());
    expect(entries).toHaveLength(6);
    for (const e of entries) {
      expect(e.orange).toBe(0);
      expect(renderToStaticMarkup(CC31_PROOF_ELEMENTS[e.path]!())).not.toContain('data-v2-primary');
    }
  });

  it.each(Object.keys(PROOF_PREVIEWS) as ProofPreview[])(
    '%s shows its document’s strings and the footer line',
    (path) => {
      const doc = PROOF_PREVIEWS[path];
      const nodes = textNodes(renderToStaticMarkup(<ProofScreen data={proofPreview(path)} />));
      const allowed = new Set([...docStrings(doc), ...PROOF_LABELS]);
      expect(nodes.filter((n) => !allowed.has(n))).toEqual([]);
      expect(nodes.at(-1)).toMatch(/^Checked with Crawlmouse · /);
    },
  );

  it('draws two sides for each pair of its document: the compare’s grades and changes, the fix’s one, the baseline’s none', () => {
    const sides = (path: ProofPreview) =>
      (renderToStaticMarkup(CC31_PROOF_ELEMENTS[path]!()).match(/data-v2-proof-side/g) ?? [])
        .length;
    const pairs = (path: ProofPreview) =>
      PROOF_PREVIEWS[path].sections.flatMap((s) => s.blocks).filter((b) => b.type === 'pair');
    for (const path of Object.keys(PROOF_PREVIEWS) as ProofPreview[]) {
      expect(sides(path), path).toBe(pairs(path).length * 2);
    }
    // The compare opens with the two grades, as pairs; the fix has its one pair; the baseline has
    // tables and no pair.
    expect(
      pairs('/v2-preview/screens/proof')
        .slice(0, 2)
        .map((b) => b.title),
    ).toEqual(['Technical SEO', 'AI readability']);
    expect(pairs('/v2-preview/screens/proof/fix')).toHaveLength(1);
    expect(pairs('/v2-preview/screens/proof/baseline')).toHaveLength(0);
  });

  it('the compare and the baseline are the generator’s documents of the fixtures’ checks', () => {
    const bad = fixture('bad-site');
    expect(PROOF_PREVIEWS['/v2-preview/screens/proof']).toEqual(
      compareDoc(
        { dataset: bad, checkId: 'c0000000-0000-4000-8000-000000000005' },
        { dataset: bad, checkId: 'c0000000-0000-4000-8000-000000000006' },
        { home: 'https://crawlmouse.com/' },
      ),
    );
    expect(PROOF_PREVIEWS['/v2-preview/screens/proof/baseline']).toEqual(
      baselineDoc(
        { dataset: fixture('clean-site'), checkId: 'c0000000-0000-4000-8000-000000000065' },
        { home: 'https://crawlmouse.com/' },
      ),
    );
    // A generated grade is the letter, with the score as the first line under it.
    // R-1: the client report is that compare, with the three client sections first.
    expect(PROOF_PREVIEWS['/v2-preview/screens/proof/client-report']).toEqual(
      withClientSections(
        PROOF_PREVIEWS['/v2-preview/screens/proof'],
        bad,
        'c0000000-0000-4000-8000-000000000006',
        'c0000000-0000-4000-8000-000000000005',
      ),
    );
    const [seo] = PROOF_PREVIEWS['/v2-preview/screens/proof'].sections[0]!.blocks;
    if (seo?.type !== 'pair') throw new Error('expected the grades as pairs');
    expect([
      seo.before.value,
      seo.before.evidence[0],
      seo.after.value,
      seo.after.evidence[0],
    ]).toEqual(['B+', '80', 'B', '79']);
  });

  it('the client report previews open with the summary, the fixes shipped and the trend, as the share page draws them', () => {
    const headings = (path: ProofPreview) =>
      Array.from(
        new JSDOM(
          renderToStaticMarkup(CC31_PROOF_ELEMENTS[path]!()),
        ).window.document.querySelectorAll('h2'),
      ).map((h) => h.textContent);
    for (const path of [
      '/v2-preview/screens/proof/client-report',
      '/v2-preview/screens/proof/client-report/fixes',
    ] as const) {
      expect(headings(path).slice(0, 3), path).toEqual([
        'Summary',
        'Fixes shipped since the last report',
        'Grade trend',
      ]);
    }
    const none = renderToStaticMarkup(
      CC31_PROOF_ELEMENTS['/v2-preview/screens/proof/client-report']!(),
    );
    expect(none).toContain('No fixes were verified since the last report.');
    const fixes = renderToStaticMarkup(
      CC31_PROOF_ELEMENTS['/v2-preview/screens/proof/client-report/fixes']!(),
    );
    expect(fixes).toContain('Link the 3 orphan pages from their sections');
    expect(fixes).toContain('The last 2 checks, oldest first');
  });
});

describe('S-531: a client report’s cover and intro note on the shared page', () => {
  const main = (path: ProofPreview) =>
    new JSDOM(renderToStaticMarkup(CC31_PROOF_ELEMENTS[path]!())).window.document.querySelector(
      'main',
    )!;

  it('shows the cover before the report’s title, and the note before its summary', () => {
    const page = main('/v2-preview/screens/proof/client-report/cover');
    const cover = page.querySelector('[data-v2-proof-cover]')!;
    expect(cover.getAttribute('aria-label')).toBe('Cover page');
    expect(cover.querySelector('p')!.textContent).toBe('Report for Example Outfitter');
    expect(Array.from(cover.querySelectorAll('dt')).map((x) => x.textContent)).toEqual([
      'Site',
      'Prepared by',
      'Checked',
    ]);
    const h1 = page.querySelector('h1')!;
    expect(cover.compareDocumentPosition(h1) & 4 /* DOCUMENT_POSITION_FOLLOWING */).toBe(4);
    const [note, summary] = Array.from(page.querySelectorAll('[data-v2-proof-card]'));
    expect(note!.querySelector('h2')!.textContent).toBe('Introduction');
    expect(note!.querySelectorAll('p')).toHaveLength(2);
    expect(summary!.querySelector('h2')!.textContent).toBe('Summary');
    // The section the agency left out.
    expect(page.textContent).not.toContain('What moved');
  });

  it('shows no cover for a document without one', () => {
    const page = main('/v2-preview/screens/proof/client-report');
    expect(page.querySelector('[data-v2-proof-cover]')).toBeNull();
    expect(page.textContent).toContain('What moved');
  });
});

// D2's shared report (research/v2-public-report.html, screens p_compare, p_proven, p_baseline):
// a breadcrumb naming the site with a read-only pill, the meta line over the title, each section a
// card, a pair's two sides with an arrow between them.
describe('D2’s shared report layout', () => {
  const doc: ReportDoc = {
    title: 'T',
    lines: ['site.test', 'Earlier check d1', 'Later check d2'],
    sections: [
      {
        heading: 'H',
        blocks: [
          {
            type: 'pair',
            title: 'P',
            before: { label: 'Before', date: 'd1', value: 'B+', evidence: ['e1'] },
            after: { label: 'After', date: 'd2', value: 'B', evidence: [] },
          },
          { type: 'facts', rows: [{ label: 'Where', value: 'robots.txt' }] },
        ],
      },
      { heading: 'H2', blocks: [{ type: 'text', text: 'x' }] },
    ],
    notMeasured: ['n1'],
    footer: { text: 'f', href: 'https://crawlmouse.com/' },
  };
  const page = (d: ReportDoc, back?: { href: string; label: string }) =>
    new JSDOM(renderToStaticMarkup(<ProofScreen data={proofView(d)} back={back} />)).window
      .document;

  it('names the site in the breadcrumb, after "Shared report", with a read-only pill', () => {
    const nav = page(doc).querySelector('nav[aria-label="Breadcrumb"]')!;
    expect([...nav.querySelectorAll('li')].map((li) => li.textContent)).toEqual([
      PROOF_COPY.shared,
      'site.test',
    ]);
    expect(nav.querySelector('[aria-current="page"]')!.textContent).toBe('site.test');
    expect(nav.querySelector('[data-v2-pill="neutral"]')!.textContent).toBe(PROOF_COPY.readOnly);
  });

  it('a member’s breadcrumb starts with the way back instead', () => {
    const nav = page(doc, { href: '/reports', label: 'Reports' }).querySelector('nav')!;
    expect([...nav.querySelectorAll('li')].map((li) => li.textContent)).toEqual([
      'Reports',
      'site.test',
    ]);
    expect(nav.querySelector('li a')!.getAttribute('href')).toBe('/reports');
  });

  it('puts the other lines in the meta list over the title, and the site once on the page', () => {
    const d = page(doc);
    const head = d.querySelector('header')!;
    expect([...head.querySelectorAll('ul > li')].map((li) => li.textContent)).toEqual([
      'Earlier check d1',
      'Later check d2',
    ]);
    expect(head.lastElementChild!.tagName).toBe('H1');
    expect(textNodes(d.body.innerHTML).filter((t) => t === 'site.test')).toHaveLength(1);
  });

  it('draws no breadcrumb site and no meta list for a document with no lines', () => {
    const d = page({ ...doc, lines: [] });
    expect(d.querySelectorAll('nav li')).toHaveLength(1);
    expect(d.querySelector('header ul')).toBeNull();
  });

  it('makes each section and the not-measured list a card', () => {
    const cards = [...page(doc).querySelectorAll('main > section')];
    expect(cards.map((c) => c.querySelector('h2')!.textContent)).toEqual([
      'H',
      'H2',
      PROOF_COPY.notMeasured,
    ]);
    for (const c of cards) expect(c.getAttribute('data-v2-proof-card')).toBe('');
  });

  it('sets an arrow, hidden from assistive technology, between a pair’s two sides', () => {
    const sides = page(doc).querySelector('[data-v2-pair-sides]')!;
    const kids = [...sides.children];
    expect(
      kids.map((k) => k.getAttribute('data-v2-proof-side') ?? k.getAttribute('data-arrow')),
    ).toEqual(['', PROOF_COPY.arrow, '']);
    expect(kids[1]!.getAttribute('aria-hidden')).toBe('true');
  });

  // CI run 48264564792: axe cannot judge the contrast of text that is only a symbol (U+2192 is in
  // its icon range), so a text arrow is "undecided" and a11y.spec fails. The stylesheet draws the
  // same glyph from the attribute, and the span holds no text for axe to weigh.
  // D2 (.crumb .pact, max-width 900px): on a phone the crumb's action box takes the row, and the
  // read-only chip inside keeps its own width. Stretching the chip itself drew a full-width bar.
  it('holds the read-only chip in a flex box, and only the box takes the row on a phone', () => {
    const crumb = page(doc).querySelector('nav[aria-label="Breadcrumb"]')!;
    const box = crumb.lastElementChild!;
    expect(box.getAttribute('data-v2-proof-crumb-actions')).toBe('');
    expect(box.children.length).toBe(1);
    expect(box.firstElementChild!.getAttribute('data-v2-pill')).toBe('neutral');
    const css = readFileSync(join(__dirname, 'ProofScreen.module.css'), 'utf8').replace(
      /\s+/g,
      ' ',
    );
    expect(css).toContain('.pact { display: flex; flex-wrap: wrap; gap: 4px; }');
    expect(css).toMatch(/@media \(max-width: 760px\) \{[^@]*\.pact \{ width: 100%; \}/);
    expect(css).not.toContain('.crumb > :last-child');
  });

  // R-1 re-audit: at 390 a 112px cell minimum pushed the last column of a three-column table past
  // the card's edge, where the scroll region cut it ("Score" read "Sc", CI run 50352771133). On a
  // phone a cell breaks only between words, sets no minimum width, and takes 8px side padding, so
  // the share page's tables fit the card. The browser check is
  // tests/visual/client-report-table-fit.spec.ts.
  it('keeps every column of a table inside the card on a phone, breaking only between words', () => {
    const css = readFileSync(join(__dirname, 'ProofScreen.module.css'), 'utf8').replace(
      /\s+/g,
      ' ',
    );
    const phone = css.slice(css.indexOf('@media (max-width: 760px)'));
    expect(phone).toContain(
      '.tableWrap table th, .tableWrap table td { padding-left: 8px; padding-right: 8px; overflow-wrap: normal; word-break: normal; }',
    );
    const phoneTableRules = phone.match(/\.tableWrap[^{]*\{[^}]*\}/g) ?? [];
    for (const rule of phoneTableRules) expect(rule).not.toMatch(/min-width|box-sizing/);
    // Outside the phone rule no cell may break inside a word either.
    const desktop = css.slice(0, css.indexOf('@media (max-width: 760px)'));
    const tableRules = desktop.match(/\.tableWrap[^{]*\{[^}]*\}/g) ?? [];
    expect(tableRules.length).toBeGreaterThan(0);
    for (const rule of tableRules) expect(rule).not.toMatch(/overflow-wrap: anywhere|break-all/);
  });

  it('draws the arrow from its attribute, so the span carries no text node', () => {
    const arrow = page(doc).querySelector('[data-v2-pair-sides] > [aria-hidden]')!;
    expect(arrow.textContent).toBe('');
    const css = readFileSync(join(__dirname, 'ProofScreen.module.css'), 'utf8');
    expect(css.replace(/\s+/g, ' ')).toContain('.arrow::before { content: attr(data-arrow); }');
  });
});

describe('a member’s way back from a report (QA dashboard walk D-28)', () => {
  const data = proofPreview('/v2-preview/screens/proof');

  it('links back to Reports when the page passes one', () => {
    const doc = new JSDOM(
      renderToStaticMarkup(
        <ProofScreen data={data} back={{ href: '/reports', label: 'Back to Reports' }} />,
      ),
    ).window.document;
    const a = doc.querySelector('[data-v2-proof-back] a')!;
    expect([a.getAttribute('href'), a.textContent]).toEqual(['/reports', 'Back to Reports']);
  });

  it('shows a client’s share link none', () => {
    const doc = new JSDOM(renderToStaticMarkup(<ProofScreen data={data} />)).window.document;
    expect(doc.querySelector('[data-v2-proof-back]')).toBeNull();
  });
});
