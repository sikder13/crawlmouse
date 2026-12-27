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
import { ResultScreen } from '../../components/v2/screens/result/ResultScreen';
import { AccessMatrix } from '../../components/v2/screens/segment/AccessMatrix';
import { buildPublicSnapshot } from '../../lib/v2/reports/build-snapshot';
import { PublicSnapshotV2Schema, type PublicSnapshotV2 } from '../../lib/v2/reports/snapshot';
import { editedWithEstimate, PARTS } from '../../lib/v2/view/ai-estimate-records';
import { aiGivenOf, aiOf, gradeText } from '../../lib/v2/view/checks';
import { endedJobSentence, type JobLine } from '../../lib/v2/view/jobs';
import { clientOffer, publicReportCard, publicReportView } from '../../lib/v2/view/public-report';
import { drawsMap, resultView, type ResultOptions } from '../../lib/v2/view/result';
import { fixView } from '../../lib/v2/view/fix';
import { accessView } from '../../lib/v2/view/segment/access';
import { changesView } from '../../lib/v2/view/segment/changes';
import { sectionFixes } from '../../lib/v2/view/segment/fixes';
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
const TOO_WIDE =
  'On the 14 pages measured, 15% of the text is readable without JavaScript. Too few pages were measured to grade the whole site.';
const report = (s: PublicSnapshotV2) => {
  const view = publicReportView(s);
  const offer = clientOffer({ billingOpen: true, agencyOpen: false });
  return { view, doc: docOf(<PublicReportScreen view={view} offer={offer} />) };
};
const reportGrade = (s: PublicSnapshotV2) =>
  report(s).doc.querySelector('section[aria-label="AI readability"]')!;

describe('A1: the estimated grade', () => {
  const { d, id, check } = editedWithEstimate('bad-site', PARTS.ANGULAR, noShares);

  it('stands on the overview with its tag, its line and "about" in the headline', () => {
    const { view, doc } = result(d, id);
    expect(view.grades[1]).toMatchObject({
      letter: 'B+',
      score: 83.99,
      withheld: false,
      estimated: true,
      low: 'B-',
      high: 'A-',
      note: 'Between B- and A-. Measured on 23 of 480 pages; Pro measures every page.',
    });
    expect(view.variant).toBe('estimated');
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
    const card = reportGrade(s);
    expect(text(card)).toContain('estimated');
    expect(text(card)).not.toContain('withheld');
    expect(card.querySelector('[data-v2-grade-letter="B+"]')).not.toBeNull();
    expect(publicReportCard(s).grades[1]!.score).toBe('83.99 / 100, estimated');
  });

  it('gives a shared report no letter where the range is too wide (www.visitdenmark.com)', () => {
    const wide = editedWithEstimate('bad-site', PARTS.VISIT_DENMARK, noShares);
    const s = buildPublicSnapshot(wide.d, wide.id, MINTED);
    expect(s.grades[1]).toEqual({
      label: 'AI readability',
      letter: null,
      score: null,
      withheld: true,
      summary: TOO_WIDE,
    });
    const card = reportGrade(s);
    expect(card.querySelector('[data-v2-grade-letter]')).toBeNull();
    expect(text(card)).toContain(TOO_WIDE);
    expect(text(card)).not.toContain('estimated');
    expect(publicReportCard(s).grades[1]).toMatchObject({ mark: 'withheld', score: null });
  });

  it('gives no letter where the range is too wide, and leads the card with what was measured', () => {
    const wide = editedWithEstimate('bad-site', PARTS.VISIT_DENMARK, noShares);
    const { view, doc } = result(wide.d, wide.id);
    expect(view.variant).toBe('withheld');
    expect(view.grades[1]).toMatchObject({ withheld: true, letter: null, score: null });
    expect(view.grades[1].estimated).toBeUndefined();
    expect(view.grades[1].summary).toBe(TOO_WIDE);
    expect(text(doc.body)).toContain(TOO_WIDE);
    expect(view.crawlers).not.toBeNull();
    // The whole card: a dash where the letter goes, then the measured fact.
    expect(text(doc.querySelector('[data-v2-grade-withheld]'))).toBe(
      `AI readability–Grade withheld${TOO_WIDE}`,
    );
    expect(doc.querySelector('[data-v2-grade-estimated]')).toBeNull();
    expect(text(doc.querySelector('h1'))).toBe(`The audit of ${view.domain} finished.`);
    expect(aiOf(wide.check)).toBeNull();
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
    ({ stopped: { at_cap, page_cap } }) as Parameters<typeof endedJobSentence>[1];

  it('says so whatever the stored job flag, with the stored cap and no plan name', () => {
    expect(endedJobSentence(line('not finished', '12901'), at(500))).toBe(
      'Crawl: stopped at the 500-page limit, 500 of 12,901 pages',
    );
    expect(endedJobSentence(line('done', '3772'), at(500))).toBe(
      'Crawl: stopped at the 500-page limit, 500 of 3,772 pages',
    );
    expect(endedJobSentence(line('done', '3772'), at(2000))).toMatch(
      /^Crawl: stopped at the 2,000-page limit, /,
    );
  });

  it.each([true, false])('is on the overview of a capped check, jobs.crawl %s', (crawl) => {
    const { d, id } = edited('bad-site', (c) => {
      c.status = 'partial';
      c.coverage = {
        ...c.coverage!,
        pages_crawled: 500,
        pages_discovered: 12901,
        stopped: { ...c.coverage!.stopped!, at_cap: true, page_cap: 500 },
        jobs: { crawl, crawler_tests: true },
      };
    });
    const said = result(d, id).view.jobs!;
    expect(said[0]).toBe('Crawl: stopped at the 500-page limit, 500 of 12,901 pages');
    expect(said.join(' ')).not.toMatch(/Crawl: (done|not finished)/);
  });

  it('reads as before when the crawl did not reach the cap', () => {
    expect(endedJobSentence(line('done', '3772'), at(500, false))).toBe(
      'Crawl: done, 500 of 3772 pages',
    );
  });

  it('says so of a crawl that met the cap with fewer pages fetched (S-610)', () => {
    const met = {
      ...at(500, false),
      pages_discovered: 3772,
      jobs: { crawl: true, crawler_tests: true },
    };
    expect(endedJobSentence({ ...line('done', '3772'), count: '493 of 3772 pages' }, met)).toBe(
      'Crawl: stopped at the 500-page limit, 493 of 3,772 pages',
    );
  });
});

describe('S-610: an audit the site refused', () => {
  const HOME_FINDING = 'The homepage has no description';
  /**
   * The site's audit ended after `pages` pages, the homepage first, by a record that also holds every
   * other cause. Its record keeps the letters of the full crawl, which its result must not show under
   * five pages we can grade. Of the site's fixes, one is a finding of the homepage made by this audit,
   * one was carried from an earlier check and not detected here, and the rest are as later, full crawls
   * measured them.
   */
  const refused = (pages: number, gradeable = pages) =>
    edited('bad-site', (c, d) => {
      const rows = d.page_results.filter((p) => p.check_id === c.id && p.status_code === 200);
      const home = rows.find((p) => p.template_key === '/')!;
      const read = [home, ...rows.filter((p) => p !== home)].slice(0, pages);
      const urls = new Set(read.map((p) => p.url));
      d.page_results = [...d.page_results.filter((p) => p.check_id !== c.id), ...read];
      d.link_edges = d.link_edges.filter((e) => e.check_id !== c.id || urls.has(e.from_url));
      // The fixture's content rows name templates this crawl did not reach.
      c.content = null;
      const [found, carried] = [...d.fixes]
        .filter((f) => f.site_id === c.site_id && f.rank !== null)
        .sort((a, b) => a.rank! - b.rank!);
      Object.assign(found!, {
        title: HOME_FINDING,
        template_key: '/',
        affected_pages: 1,
        last_measured_check_id: c.id,
        last_state: 'detected',
      });
      Object.assign(carried!, {
        affected_pages: 1,
        template_key: '/',
        last_measured_check_id: c.id,
        last_state: 'indeterminate',
      });
      c.status = 'partial';
      c.coverage = {
        ...c.coverage!,
        pages_crawled: pages,
        pages_discovered: 900,
        pages_sampled: Math.min(pages, c.coverage!.pages_sampled),
        templates: c.coverage!.templates.filter((t) =>
          read.some((p) => p.template_key === t.template_key),
        ),
        gradeable,
        excluded: [],
        stopped: {
          page_cap: 500,
          at_cap: true,
          time_ran_out: true,
          site_stopped: true,
          refused: true,
        },
        jobs: { crawl: false, crawler_tests: false },
      };
    });
  /** The fixes a view lists, by id: its three groups together. */
  const listed = (view: ReturnType<typeof result>['view']) => [
    ...view.triage.fixNow,
    ...view.triage.needsReview.map((x) => x.id),
    ...view.triage.opportunities,
  ];

  it.each([
    [1, 1],
    [4, 4],
    [5, 5],
    [9, 9],
    [9, 4],
  ])(
    'is headed by the refusal, said once, after %i pages of which %i can be graded',
    (pages, gradeable) => {
      const { d, id } = refused(pages, gradeable);
      const { view, doc } = result(d, id);
      expect(text(doc.querySelector('h1'))).toBe(
        `This site refused our requests after ${pages} ${pages === 1 ? 'page' : 'pages'}.`,
      );
      const said = text(doc.body);
      expect(said.split('This site refused our requests')).toHaveLength(2);
      expect(said).not.toMatch(/page cap|-page limit|time ran out|the site stopped it|cut short/);
      expect(said).not.toMatch(/AI search reads/);
      expect(view.jobs![0]).toMatch(new RegExp(`^Crawl: not finished, ${pages} of `));
    },
  );

  it.each([
    [1, 'one page'],
    [4, 'four pages'],
  ])('with %i pages we can grade, gives no letter and no score for either grade', (n, words) => {
    const { d, id, check } = refused(n);
    // The record holds both letters, so it is the result that withholds them.
    expect(check.technical_seo!.grade).not.toBeNull();
    expect(check.ai_readability!.grade).not.toBeNull();
    const { view, doc } = result(d, id);
    for (const g of view.grades)
      expect(g, g.label).toMatchObject({ letter: null, score: null, withheld: true, basis: null });
    expect(view.grades.map((g) => g.summary)).toEqual([
      `This audit read ${words} we can grade. The Technical SEO grade needs at least five, so none is given.`,
      `This audit read ${words} we can grade. The AI readability letter needs at least five, so none is given.`,
    ]);
    expect(doc.querySelectorAll('[data-v2-grade-withheld]')).toHaveLength(2);
    const said = text(doc.body);
    expect(said).not.toMatch(/\d \/ 100/);
    // Nor in a sentence about what a fix would move.
    expect(said).not.toMatch(/(AI readability|Technical SEO) (about )?\d+(\.\d+)? →/);
  });

  it('with five pages we can grade, may show the grades under the refusal', () => {
    const { d, id, check } = refused(5);
    const { view, doc } = result(d, id);
    expect(view.grades.map((g) => g.letter)).toEqual([
      check.technical_seo!.grade,
      check.ai_readability!.grade,
    ]);
    expect(doc.querySelectorAll('[data-v2-grade-withheld]')).toHaveLength(0);
    expect(text(doc.querySelector('h1'))).toBe(view.refusal);
  });

  it('tells the site’s owner once how to allow our crawler, and claims no cause', () => {
    const { d, id } = refused(5);
    const { doc } = result(d, id);
    const line = text(doc.querySelector('[data-v2-refusal] p'));
    expect(line).toBe(
      'If this is your site, you can allow Crawlmouse in your firewall or traffic filter, and stop answering our crawler with HTTP 429.',
    );
    expect(text(doc.body).split(line)).toHaveLength(2);
    expect(line).not.toMatch(/because|blocked|caused|is blocking/i);
  });

  it('counts one page as one page', () => {
    const { d, id } = refused(1);
    expect(resultView(d, id, { map: null }).refusal).toBe(
      'This site refused our requests after 1 page.',
    );
  });

  it.each([1, 4, 5])(
    'lists the homepage finding and no fix its %i pages do not support',
    (pages) => {
      const { d, id, check } = refused(pages);
      const whole = edited('bad-site');
      const before = resultView(whole.d, whole.id, { map: null });
      const { view, doc } = result(d, id);
      const ids = listed(view);
      const fixes = ids.map((x) => d.fixes.find((f) => f.id === x)!);
      expect(view.fixes!.total).toBe(ids.length);
      expect(view.fixes!.total).toBeLessThan(before.fixes!.total);
      expect(fixes.map((f) => f.title)).toContain(HOME_FINDING);
      expect(text(doc.body)).toContain(HOME_FINDING);
      const templates = new Set(check.coverage!.templates.map((t) => t.template_key));
      for (const f of fixes) {
        expect(f.affected_pages, f.title).toBeLessThanOrEqual(pages);
        expect(f.template_key === null || templates.has(f.template_key), f.title).toBe(true);
      }
      // The one carried from an earlier check, which this one did not detect.
      expect(fixes.some((f) => f.last_state === 'indeterminate')).toBe(false);
      // The section pages, the map and a fix's own page count the same fixes.
      const sections = ['crawler_access', 'without_js', 'structure', 'content'] as const;
      const perSection = sections.map((s) => sectionFixes(d, check, s, 'pro').open.length);
      expect(perSection.reduce((a, b) => a + b, 0)).toBe(ids.length);
      const home = fixes.find((f) => f.title === HOME_FINDING)!;
      expect(fixView(d, id, home.id, { plan: 'pro' }).frame.position).toMatch(
        new RegExp(` of ${ids.length}$`),
      );
    },
  );

  it('with no fix from its pages, says what was not measured and never that all is clear', () => {
    const { d, id } = refused(5);
    d.fixes.forEach((f) => (f.last_state = 'indeterminate'));
    d.fixes.forEach((f) => (f.last_measured_check_id = id));
    const { view, doc } = result(d, id);
    expect(view.fixes).toBeNull();
    expect(view.first.kind).toBe('unmeasured');
    expect(view.variant).not.toBe('clean');
    expect(text(doc.querySelector('h1'))).toBe(view.refusal);
  });

  it('a fix it does not list still opens from the site’s own table', () => {
    const { d, id } = refused(5);
    const shown = listed(result(d, id).view);
    const others = d.fixes.filter(
      (f) => f.first_seen_check_id === id && f.rank !== null && !shown.includes(f.id),
    );
    expect(others.length).toBeGreaterThan(0);
    for (const f of others)
      expect(fixView(d, id, f.id, { plan: 'pro' }).kind, f.title).not.toBe('resolved');
  });

  it('has a retry button that is not the screen’s primary action', () => {
    const { d, id } = refused(5);
    const buttons = [...result(d, id).doc.querySelectorAll('[data-v2-refusal] button')];
    expect(buttons.map(text)).toEqual(['Retry the audit']);
    expect(buttons[0]!.outerHTML).not.toMatch(/primary/);
  });

  it('is said of no other check', () => {
    const { d, id } = edited('bad-site');
    const { view, doc } = result(d, id);
    expect(view.refusal).toBeNull();
    expect(doc.querySelector('[data-v2-refusal]')).toBeNull();
    expect(text(doc.body)).not.toContain('HTTP 429');
  });

  it('a stop we have no name for keeps the audit and says only that the site stopped it', () => {
    const { d, id } = edited('bad-site', (c) => {
      c.status = 'partial';
      c.coverage = {
        ...c.coverage!,
        pages_crawled: 40,
        pages_discovered: 900,
        stopped: {
          page_cap: 500,
          at_cap: false,
          time_ran_out: false,
          site_stopped: true,
          unknown_stop: true,
        },
        jobs: { crawl: false, crawler_tests: true },
      };
    });
    const { view, doc } = result(d, id);
    expect(view.jobs![0]).toMatch(/^Crawl: not finished, \d+ of \d+ pages, the site stopped it$/);
    expect(text(doc.querySelector('[data-v2-jobs]'))).toContain('the site stopped it');
    expect(view.refusal).toBeNull();
    expect(view.grades[1].letter).not.toBeNull();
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
      const rows = d.page_results.filter((p) => p.check_id === c.id);
      const home = rows.find((p) => p.without_js)!;
      c.coverage = {
        ...c.coverage!,
        pages_crawled: 1,
        templates: c.coverage!.templates.filter((t) => t.template_key === home.template_key),
      };
      // The fixture's content rows name the templates left out above.
      c.content = null;
      home.without_js = { ...home.without_js!, raw_words: 0, rendered_words: 28, state };
      d.page_results = [...d.page_results.filter((p) => p.check_id !== c.id), home];
      d.link_edges = d.link_edges.filter((e) => e.check_id !== c.id);
    });

  it('is told so in the headline and the first line', () => {
    const { d, id } = onePage('empty_shell');
    const { view, doc } = result(d, id);
    expect(text(doc.querySelector('h1'))).toBe(`AI crawlers see an empty page on ${view.domain}.`);
    expect(text(doc.querySelector('[data-v2-verdict]'))).toBe(
      '0 of 28 words are in the HTML. The content appears only after JavaScript runs.',
    );
  });

  it('is not said of one page that holds its text, nor of a larger crawl', () => {
    const { d, id } = onePage('readable');
    expect(resultView(d, id, { map: null }).emptyPage).toBe(false);
    const all = edited('bad-site');
    expect(resultView(all.d, all.id, { map: null }).emptyPage).toBe(false);
  });
});
