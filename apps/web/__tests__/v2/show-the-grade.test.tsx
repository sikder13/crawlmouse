/**
 * Issue #594 as rendered: the estimated grade on every screen that shows the letter, the crawler
 * tables without an empty text column, the page-cap job line, the map thumbnail and the empty page.
 */
import { JSDOM } from 'jsdom';
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { Check, FixtureDataset } from '@crawlmouse/types/v2';
import { auditPage } from '../../app/audit/[id]/_lib/page-data';
import { PublicReportScreen } from '../../components/v2/screens/public-report/PublicReportScreen';
import { AuditPageProvider } from '../../components/v2/screens/result/AuditPage';
import { headline, ResultScreen } from '../../components/v2/screens/result/ResultScreen';
import { AccessMatrix } from '../../components/v2/screens/segment/AccessMatrix';
import { GATES } from '../../lib/entitlement-v2';
import { buildPublicSnapshot } from '../../lib/v2/reports/build-snapshot';
import { PublicSnapshotV2Schema } from '../../lib/v2/reports/snapshot';
import { editedWithEstimate, PARTS } from '../../lib/v2/view/ai-estimate-records';
import { aiGivenOf, aiOf, gradeText } from '../../lib/v2/view/checks';
import { endedJobSentence, type JobLine } from '../../lib/v2/view/jobs';
import { clientOffer, publicReportCard, publicReportView } from '../../lib/v2/view/public-report';
import { drawsMap, resultView, type ResultOptions } from '../../lib/v2/view/result';
import { accessView } from '../../lib/v2/view/segment/access';
import { changesView } from '../../lib/v2/view/segment/changes';
import { edited } from '../../lib/v2/view/segment/test-helpers';

const MINTED = '2026-11-12T18:00:00.000Z';
const TEXT_COLUMN = 'Text it can read';
const text = (el: Element | null | undefined) =>
  (el?.textContent ?? '').replace(/\s+/g, ' ').trim();
const docOf = (el: ReactElement) =>
  new JSDOM(`<body>${renderToStaticMarkup(el)}</body>`).window.document;

function result(d: FixtureDataset, id: string, options: Partial<ResultOptions> = {}) {
  const view = resultView(d, id, { map: null, ...options });
  const doc = docOf(
    <AuditPageProvider page={auditPage(id, 'result')}>
      <ResultScreen data={view} checkId={id} />
    </AuditPageProvider>,
  );
  return { view, doc };
}
const heads = (doc: Document) => [...doc.querySelectorAll('th[scope="col"]')].map(text);
const noShares = (c: Check) => c.crawlers.forEach((x) => (x.text_share = null));

describe('A1: the estimated grade', () => {
  const { d, id, check } = editedWithEstimate('bad-site', PARTS.ANGULAR, noShares);

  it('stands on the overview with its tag, its line and "about" in the headline', () => {
    const { view, doc } = result(d, id);
    expect(view.grades[1]).toMatchObject({
      letter: 'B+',
      score: 83.99,
      withheld: false,
      estimated: true,
    });
    expect(text(doc.querySelector('h1'))).toBe(`AI search reads ${view.domain} as about a B+.`);
    expect(text(doc.querySelector('[data-v2-grade-estimated]'))).toBe('estimated');
    expect(text(doc.body)).toContain('Between B- and A-. Measured on 23 of 480 pages; Pro');
    expect(text(doc.body)).not.toMatch(/withheld/i);
  });

  it('keeps the crawler table of a check the engine withheld', () => {
    expect(result(d, id).view.crawlers).toHaveLength(check.crawlers.length);
  });

  it('is shown to the account screens, and never compared as a given grade', () => {
    expect(gradeText(aiOf(check)!)).toBe('B+ 83.99 estimated');
    expect(aiGivenOf(check)).toBeNull();
  });

  it('is what the audit history says', () => {
    const said = JSON.stringify(changesView(d, id));
    expect(said).toContain('AI readability B+ · 83.99 · estimated');
    expect(said).not.toContain('AI readability withheld');
  });

  it('is kept by a newly minted shared report, tagged on the page and the card', () => {
    const s = buildPublicSnapshot(d, id, MINTED);
    expect(s.grades[1]).toMatchObject({ letter: 'B+', withheld: false, estimated: true });
    const doc = docOf(
      <PublicReportScreen
        view={publicReportView(s)}
        offer={clientOffer({ billingOpen: true, agencyOpen: false })}
      />,
    );
    const card = text(doc.querySelector('section[aria-label="AI readability"]'));
    expect(card).toContain('estimated');
    expect(card).not.toContain('withheld');
    expect(publicReportCard(s).grades[1]!.score).toBe('83.99 / 100, estimated');
  });

  it('leaves a check withheld for another reason as it was', () => {
    const other = editedWithEstimate('bad-site', {
      ...PARTS.ANGULAR,
      reasons: ['too_few_pages_read', 'readable_unmeasured'],
    });
    const { view } = result(other.d, other.id);
    expect(view.grades[1]).toMatchObject({ withheld: true, letter: null });
  });
});

describe('A3: the text column', () => {
  const none = editedWithEstimate('bad-site', PARTS.VISIT_DENMARK, noShares);
  const LINE = 'Text readable without JavaScript: 15% of the site’s text';

  it('is not drawn on the overview when no crawler holds a share; the site’s share is one line', () => {
    const { doc } = result(none.d, none.id);
    expect(heads(doc)).not.toContain(TEXT_COLUMN);
    expect(text(doc.querySelector('[data-v2-text-line]'))).toBe(LINE);
  });

  it('is not drawn in the access matrix either, whose group rows still span the table', () => {
    const v = accessView(none.d, none.id);
    const doc = docOf(<AccessMatrix {...v} />);
    expect(heads(doc)).not.toContain(TEXT_COLUMN);
    expect(text(doc.querySelector('[data-v2-text-line]'))).toBe(LINE);
    const span = doc.querySelector('[data-v2-group] td')!.getAttribute('colspan');
    expect(Number(span)).toBe(heads(doc).length);
  });

  it('is drawn, with no line, when a crawler holds one', () => {
    const { d, id } = edited('bad-site');
    const doc = docOf(<AccessMatrix {...accessView(d, id)} />);
    expect(heads(doc)).toContain(TEXT_COLUMN);
    expect(doc.querySelector('[data-v2-text-line]')).toBeNull();
    const span = doc.querySelector('[data-v2-group] td')!.getAttribute('colspan');
    expect(Number(span)).toBe(heads(doc).length);
  });

  const report = (s: Parameters<typeof publicReportView>[0]) => {
    const view = publicReportView(s);
    const offer = clientOffer({ billingOpen: true, agencyOpen: false });
    return { view, doc: docOf(<PublicReportScreen view={view} offer={offer} />) };
  };

  it('is not drawn on a shared report, new or already shared; only a new one has the line', () => {
    const minted = buildPublicSnapshot(none.d, none.id, MINTED);
    const now = report(minted);
    expect(heads(now.doc)).not.toContain(TEXT_COLUMN);
    expect(text(now.doc.querySelector('[data-v2-text-line]'))).toBe(LINE);
    // A snapshot minted before this change holds no share of the site's text.
    const { textShare: _, ...old } = minted;
    expect(PublicSnapshotV2Schema.safeParse(old).success).toBe(true);
    const before = report(old);
    expect(heads(before.doc)).not.toContain(TEXT_COLUMN);
    expect(before.doc.querySelector('[data-v2-text-line]')).toBeNull();
    // With no share in the table, the note under it explains none and stars nothing.
    expect(before.view.crawlerNote).toBe(
      'Googlebot and Bingbot are allowed by robots.txt; we do not send requests in their name.',
    );
    expect(before.view.crawlers.some((c) => c.text.includes('*'))).toBe(false);
  });
});

describe('A5: a crawl that stopped at its page cap', () => {
  const line = (state: string, found: string): JobLine =>
    ({
      job: 'crawl',
      label: 'Crawl',
      state,
      count: `500 of ${found} pages`,
      finish: null,
    }) as JobLine;
  const at = (page_cap: number, at_cap = true) =>
    ({ at_cap, page_cap }) as NonNullable<Check['coverage']>['stopped'];

  it('says so whatever the stored job flag, and names the plan from the stored cap', () => {
    const free = GATES.free.pagesPerCheck;
    expect(free).toBe(500);
    expect(endedJobSentence(line('not finished', '12901'), at(free))).toBe(
      'Crawl: stopped at the 500-page Free limit, 500 of 12,901 pages',
    );
    expect(endedJobSentence(line('done', '3772'), at(free))).toBe(
      'Crawl: stopped at the 500-page Free limit, 500 of 3,772 pages',
    );
    expect(endedJobSentence(line('done', '3772'), at(GATES.pro.pagesPerCheck))).toMatch(
      /^Crawl: stopped at the 2,000-page Pro limit/,
    );
    expect(endedJobSentence(line('done', '3772'), at(750))).toMatch(
      /^Crawl: stopped at the 750-page limit/,
    );
  });

  it('reads as before when the crawl did not reach the cap', () => {
    expect(endedJobSentence(line('done', '3772'), at(500, false))).toBe(
      'Crawl: done, 500 of 3772 pages',
    );
  });
});

describe('A6: the map thumbnail', () => {
  const { d, id } = edited('bad-site');
  const node = (nid: string) => ({ id: nid }) as NonNullable<ResultOptions['map']>['nodes'][number];
  const at = (x: number) => ({ x, y: 10 }) as { x: number; y: number };

  it('is hidden when the stored drawing is a single dot', () => {
    const dot = { nodes: [node('a'), node('b')], positions: { a: at(10), b: at(10.2) } };
    expect(drawsMap(dot)).toBe(false);
    const { view, doc } = result(d, id, { map: dot });
    expect(view.map).toMatchObject({ nodes: null, positions: null, dot: true });
    expect(text(doc.body)).not.toContain('No drawing was stored');
  });

  it('is drawn when it shows more than one', () => {
    expect(drawsMap({ nodes: [node('a'), node('b')], positions: { a: at(10), b: at(40) } })).toBe(
      true,
    );
  });
});

describe('A7: a site that is empty until JavaScript runs', () => {
  const onePage = (state: 'empty_shell' | 'readable') =>
    edited('bad-site', (c, d) => {
      c.coverage = { ...c.coverage!, pages_crawled: 1 };
      const rows = d.page_results.filter((p) => p.check_id === c.id);
      const home = rows.find((p) => p.without_js)!;
      home.without_js = { ...home.without_js!, state } as typeof home.without_js;
      d.page_results = [...d.page_results.filter((p) => p.check_id !== c.id), home];
      d.link_edges = d.link_edges.filter((e) => e.check_id !== c.id);
    });

  it('is told so in the headline', () => {
    const { d, id } = onePage('empty_shell');
    const view = resultView(d, id, { map: null });
    expect(headline(view)).toBe(
      `AI crawlers see an empty page on ${view.domain}. The content only appears after JavaScript runs.`,
    );
  });

  it('is not said of one page that holds its text, nor of a larger crawl', () => {
    const { d, id } = onePage('readable');
    expect(resultView(d, id, { map: null }).emptyPage).toBe(false);
    const all = edited('bad-site');
    expect(resultView(all.d, all.id, { map: null }).emptyPage).toBe(false);
  });
});
