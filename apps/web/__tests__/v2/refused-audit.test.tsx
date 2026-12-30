/**
 * S-610, the overview of an audit the site refused, as rendered. The record is shaped like production
 * check d0bef975 of large-refuse.lab.crawlmouse.com: six pages answered 200, two answered 429, 2,473
 * pages were found under a cap of 500, and the stored check holds both grades. The crawler tests ran on
 * the six pages, or did not run.
 */
import { JSDOM } from 'jsdom';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  CheckSchema,
  PageResultSchema,
  type CrawlerResult,
  type SignalKind,
} from '@crawlmouse/types/v2';
import { auditPage } from '../../app/audit/[id]/_lib/page-data';
import { AuditPageProvider } from '../../components/v2/screens/result/AuditPage';
import { ResultScreen } from '../../components/v2/screens/result/ResultScreen';
import { isAi } from '../../lib/v2/sentences';
import { resultView } from '../../lib/v2/view/result';
import { edited } from '../../lib/v2/view/segment/test-helpers';

const text = (el: Element | null | undefined) =>
  (el?.textContent ?? '').replace(/\s+/g, ' ').trim();

const READ = [
  '/',
  '/departments/books',
  '/departments/garden',
  '/departments/kitchen',
  '/departments/office',
  '/departments/toys',
];
const REFUSED = ['/products/1', '/products/2'];
const HOME_FINDING = 'The homepage has no description';
const DEPARTMENTS = '/departments/:slug';
const PRODUCTS = '/products/:slug';
const NO_GRADE = 'The site refused the crawl, so the pages read cannot stand for the site.';

interface Shape {
  /** The crawler tests ran on the six pages read. */
  tested: boolean;
  /** The pages read gave one finding, of the homepage. */
  finding?: boolean;
  /** The pages that answered 200: the first of `READ`. */
  read?: number;
  crawler?: (c: CrawlerResult) => void;
  /** With no crawler tests, the pages planned for them: none, as on staging, or the six read. */
  planned?: number;
  /** The pages the crawler tests reached before they stopped, the job left unfinished. */
  reached?: number;
  /** The signals the check determined; every other one is undetermined. */
  signals?: Partial<Record<SignalKind, 'detected' | 'not_detected'>>;
}

/** Staging's two: looked for on the six pages and in robots.txt, and found in neither. */
const NEITHER = { schema_org: 'not_detected', content_signals: 'not_detected' } as const;

function refused({
  tested,
  finding = false,
  read = 6,
  crawler,
  planned = read,
  reached,
  signals = NEITHER,
}: Shape) {
  const made = edited('bad-site', (c, d) => {
    const own = d.page_results.filter((p) => p.check_id === c.id && p.status_code === 200);
    const origin = new URL(own[0]!.url).origin;
    const row = own.find((p) => p.template_key === '/')!;
    const paths = READ.slice(0, read);
    for (const s of c.signals) s.state = signals[s.signal] ?? 'indeterminate';
    const rows = [...paths, ...REFUSED].map((path, i) => {
      const ok = !REFUSED.includes(path);
      const crawled = ok && tested && (reached === undefined || i < reached);
      return {
        ...row,
        url: `${origin}${path}`,
        final_url: `${origin}${path}`,
        canonical_declared: null,
        template_key: path === '/' ? '/' : ok ? DEPARTMENTS : PRODUCTS,
        status_code: ok ? 200 : 429,
        depth: path === '/' ? 0 : 1,
        is_orphan: false,
        js_only: false,
        suggested_parent_url: null,
        links_in: 1,
        links_out: path === '/' ? 7 : 0,
        sampled: ok && i < planned,
        crawlers_reached: crawled ? 6 : null,
        crawlers_reading_text: crawled ? 6 : null,
        content_failures: ok ? [] : null,
        without_js:
          ok && tested
            ? { raw_words: 400, rendered_words: 400, text_share: 1, state: 'readable' as const }
            : null,
      };
    });
    d.page_results = [
      ...d.page_results.filter((p) => p.check_id !== c.id),
      // Not in the order the screen lists them.
      ...rows.reverse(),
    ];
    const edge = d.link_edges.find((e) => e.check_id === c.id)!;
    d.link_edges = [
      ...d.link_edges.filter((e) => e.check_id !== c.id),
      ...[...paths.slice(1), ...REFUSED].map((path) => ({
        ...edge,
        from_url: `${origin}/`,
        to_url: `${origin}${path}`,
      })),
    ];
    const first = d.fixes
      .filter((f) => f.site_id === c.site_id && f.rank !== null)
      .sort((a, b) => a.rank! - b.rank!)[0]!;
    d.fixes = finding
      ? [
          {
            ...first,
            title: HOME_FINDING,
            template_key: '/',
            affected_pages: 1,
            last_measured_check_id: c.id,
            last_state: 'detected' as const,
          },
        ]
      : [];
    c.status = 'partial';
    Object.assign(c.technical_seo!, { grade: 'A-', score: 87.5 });
    // With no crawler measured the engine stores no AI letter (I4), so there only the other is stored.
    if (tested) {
      Object.assign(c.ai_readability!, { grade: 'B-', total: 70.8 });
      const parts = c.ai_readability!.components;
      parts.access.score = 40;
      parts.readable.score = 18;
      parts.quotable.score = 8.8;
      parts.signals.score = 4;
    } else c.ai_readability = structuredClone(edited('challenged-site').check.ai_readability);
    c.coverage = {
      ...c.coverage!,
      pages_discovered: 2473,
      pages_crawled: read + 2,
      pages_sampled: planned,
      gradeable: read,
      excluded: [],
      excluded_by_robots: 0,
      templates: [
        { template_key: '/', label: 'Homepage', pages: 1 },
        { template_key: DEPARTMENTS, label: 'Departments', pages: read - 1 },
        { template_key: PRODUCTS, label: 'Products', pages: 2 },
      ].filter((t) => t.pages > 0),
      stopped: {
        page_cap: 500,
        at_cap: false,
        time_ran_out: false,
        site_stopped: true,
        refused: true,
      },
      jobs: { crawl: false, crawler_tests: tested && reached === undefined },
    };
    for (const x of c.content!.checks)
      x.by_template = [{ template_key: '/', passing: 1, total: 1 }];
    Object.assign(c.structure!, { internal_links: 7, orphan_pages: 0 });
    if (tested) Object.assign(c.without_js!, { site_text_share: 1 });
    else c.without_js = null;
    for (const x of c.crawlers) {
      if (isAi(x))
        Object.assign(
          x,
          tested
            ? {
                verdict: 'allowed',
                evidence_class: 'simulated',
                status: 200,
                pages_measured: read,
                pages_served: read,
                cause: null,
                text_share: 1,
                by_template: ['/', DEPARTMENTS].map((template_key) => ({
                  template_key,
                  verdict: 'allowed',
                  status: 200,
                })),
              }
            : {
                verdict: 'not_measured',
                status: null,
                pages_measured: 0,
                pages_served: 0,
                cause: null,
                text_share: null,
                by_template: [],
              },
        );
      crawler?.(x);
    }
  });
  const view = resultView(made.d, made.id, { map: null });
  const doc = new JSDOM(
    `<body>${renderToStaticMarkup(
      <AuditPageProvider page={auditPage(made.id, 'result')}>
        <ResultScreen data={view} checkId={made.id} />
      </AuditPageProvider>,
    )}</body>`,
  ).window.document;
  return { ...made, view, doc, said: text(doc.body) };
}

type Result = ReturnType<typeof refused>;
/** The words beside a crawler in the list near the headline, and in the crawler table. */
const listed = ({ doc }: Result) =>
  Object.fromEntries(
    [...doc.querySelectorAll('[data-v2-access] li')].map((li) => [
      text(li.firstElementChild),
      text(li.querySelector('[data-v2-tested]')),
    ]),
  );
const tabled = ({ doc }: Result) =>
  Object.fromEntries(
    [...doc.querySelectorAll('tr')]
      .filter((tr) => tr.querySelector('[data-v2-tested]'))
      .map((tr) => [text(tr.firstElementChild), text(tr.querySelector('[data-v2-tested]'))]),
  );

const CASES = [
  ['crawler tests on the six pages', { tested: true }],
  ['no crawler tests', { tested: false }],
  ['crawler tests and a finding', { tested: true, finding: true }],
  ['no crawler tests and a finding', { tested: false, finding: true }],
  ['no crawler tests, and no page planned for them', { tested: false, planned: 0 }],
] as const;

describe('S-610: a refused audit shaped like large-refuse.lab', () => {
  it.each(CASES)('the record is one the contract accepts: %s', (_name, shape) => {
    const { check, d } = refused(shape);
    expect(CheckSchema.safeParse(check).error?.issues ?? []).toEqual([]);
    for (const p of d.page_results.filter((x) => x.check_id === check.id))
      expect(PageResultSchema.safeParse(p).error?.issues ?? []).toEqual([]);
  });

  it.each(CASES)(
    'refused audit (a): the headline is the refusal after the 6 pages read, with no letter: %s',
    (_name, shape) => {
      const { doc, view, said } = refused(shape);
      expect(text(doc.querySelector('h1'))).toBe('The site refused the crawl after 6 pages.');
      // The one count of pages read, wherever the screen gives it.
      expect(view.crawledLine).toBe('6 of 2,473 pages read');
      expect(view.map.pages).toBe(6);
      expect(said).toContain('We read 6 of the 2,473 pages we found.');
    },
  );

  it('refused audit (a): one page read is one page', () => {
    const { doc } = refused({ tested: true, read: 1 });
    expect(text(doc.querySelector('h1'))).toBe('The site refused the crawl after 1 page.');
  });

  it.each(CASES)(
    'refused audit (b): both grades are withheld for the refusal, whatever is stored: %s',
    (_name, shape) => {
      const { check, view, doc, said } = refused(shape);
      expect(check.technical_seo!.grade).toBe('A-');
      expect(check.ai_readability!.grade).toBe(shape.tested ? 'B-' : null);
      for (const g of view.grades)
        expect(g).toMatchObject({
          letter: null,
          score: null,
          withheld: true,
          basis: null,
          summary: NO_GRADE,
        });
      const cards = [...doc.querySelectorAll('[data-v2-grade-withheld]')].map(text);
      expect(cards).toHaveLength(2);
      for (const card of cards) expect(card).toContain(NO_GRADE);
      expect(doc.querySelector('[data-v2-grade-letter], [data-v2-grade-estimated]')).toBeNull();
      expect(said).not.toMatch(/87\.5|70\.8|\bA-|\bB-|at least five|estimated letter/);
      expect(doc.querySelector('[data-v2-confidence]')).toBeNull();
      expect(said).not.toMatch(/Confidence:/);
    },
  );

  it.each(CASES)(
    'refused audit (c): the crawl’s stop reason is the refusal, and no other: %s',
    (_name, shape) => {
      const { check, view, doc, said } = refused(shape);
      expect(check.coverage!.stopped!.at_cap).toBe(false);
      const line = 'Crawl: the site refused our requests, 6 read, 2 refused, of 2,473 found';
      expect(view.jobs![0]).toBe(line);
      expect(text(doc.querySelector('[data-v2-jobs] li'))).toBe(line);
      expect(said).not.toMatch(
        /page limit|-page limit|page cap|500|time budget|time ran out|the site stopped it/,
      );
    },
  );

  it.each(CASES)('refused audit (d): no verdict on the whole site anywhere: %s', (_name, shape) => {
    const { said } = refused(shape);
    expect(said).not.toMatch(/nothing material is wrong|nothing to fix/i);
    expect(said).not.toMatch(/crawlers? (all )?get in/i);
    expect(said).not.toMatch(/\ball (four|six|scored|AI)\b/i);
    expect(said).not.toMatch(/Is a competitor this readable/);
  });

  it('refused audit (d): crawler rows say what was tested when the tests ran on 6 pages', () => {
    const r = refused({ tested: true });
    const ai = r.check.crawlers.filter(isAi).map((c) => c.ua);
    expect(ai).toHaveLength(6);
    expect(listed(r)).toEqual(
      Object.fromEntries(ai.map((ua) => [ua, '6 pages tested, allowed on those'])),
    );
    expect(tabled(r)).toEqual({
      ...listed(r),
      Googlebot: 'robots.txt allows it',
      Bingbot: 'robots.txt allows it',
    });
    const heads = [...r.doc.querySelectorAll('th')].map(text);
    expect(heads).toContain('What was tested');
    expect(heads).not.toContain('Verdict');
    // The sections describe the pages tested, by their number.
    const [access, withoutJs] = r.view.doors;
    expect(access!.pill.label).toBe('6 pages tested');
    expect(withoutJs!.pill.label).toBe('100% on 6 pages');
  });

  it('refused audit (d): crawler rows say not tested when the tests did not run', () => {
    const r = refused({ tested: false });
    expect(new Set(Object.values(listed(r)))).toEqual(new Set(['not tested']));
    expect(tabled(r)).toEqual({
      ...listed(r),
      Googlebot: 'robots.txt allows it',
      Bingbot: 'robots.txt allows it',
    });
    expect(r.view.doors[0]!.pill.label).toBe('not tested');
    expect(r.said).not.toMatch(/allowed on/);
  });

  it('refused audit (d): each crawler’s row is its own count and outcome', () => {
    const r = refused({
      tested: true,
      crawler: (c) => {
        const all = (verdict: CrawlerResult['verdict'], over: object) =>
          Object.assign(c, {
            verdict,
            by_template: c.by_template.map((t) => ({ ...t, verdict })),
            ...over,
          });
        if (c.ua === 'GPTBot') all('blocked_by_ua_rule', { status: 403, pages_served: 0 });
        if (c.ua === 'ClaudeBot') all('allowed', { pages_measured: 5, pages_served: 4 });
        if (c.ua === 'PerplexityBot')
          all('disallowed_by_robots', { evidence_class: 'declared', status: null });
      },
    });
    expect(listed(r)).toMatchObject({
      GPTBot: '6 pages tested, blocked on those',
      ClaudeBot: '5 pages tested, allowed on 4 of those',
      PerplexityBot: 'robots.txt disallows it',
      'OAI-SearchBot': '6 pages tested, allowed on those',
    });
    expect(tabled(r)).toMatchObject(listed(r));
  });

  it.each(CASES)(
    'refused audit (e): the pages read are listed by path, with how to allow the crawler and a retry: %s',
    (_name, shape) => {
      const { doc, said } = refused(shape);
      const card = doc.querySelector('[data-v2-pages-read]')!;
      const rows = [...card.querySelectorAll('tbody tr')].map((tr) =>
        [...tr.querySelectorAll('td, th')].map(text),
      );
      expect(rows).toEqual(READ.map((path) => [path, '200']));
      expect(text(card)).toContain('2 more answered HTTP 429 and were not read.');
      for (const path of REFUSED) expect(said).not.toContain(path);
      expect(text(doc.querySelector('[data-v2-refusal] p'))).toMatch(/you can allow Crawlmouse/);
      expect([...doc.querySelectorAll('[data-v2-refusal] button')].map(text)).toEqual([
        'Retry the audit',
      ]);
    },
  );

  it('refused audit (e): a finding those pages support is shown, as theirs', () => {
    const { view, said } = refused({ tested: true, finding: true });
    expect(view.fixes!.total).toBe(1);
    expect(said).toContain(HOME_FINDING);
    expect(view.decision.verdict).toBe(
      `The most important finding on the pages read: ${HOME_FINDING}`,
    );
    expect(view.read!.findings).toBe('The findings on this screen come from these pages alone.');
  });

  it('refused audit (e): with no finding, says so of those pages alone', () => {
    const { view, said } = refused({ tested: true });
    expect(view.fixes).toBeNull();
    expect(view.read!.findings).toBe('No finding came from these pages.');
    expect(said).toContain(
      'No finding came from the 6 pages read. The other 2,467 found were not read.',
    );
  });

  it('refused audit (b): a finding is given no points of a grade that is not given', () => {
    const { view, said } = refused({ tested: true, finding: true });
    expect(view.fixes!.rows.map((r) => r.points)).toEqual(['not graded']);
    expect(said).not.toMatch(/\+\d+ (AI|SEO)/);
  });

  it('refused audit (d): the sections give the count of pages read, and robots.txt no text share', () => {
    const { view, said } = refused({ tested: true });
    const links = view.doors.find((x) => x.title === 'Broken links and page basics')!;
    expect(links.coverage).toEqual({ read: 'Read 6 pages' });
    expect(said).not.toContain('Checked 8 pages');
    for (const c of view.crawlers!)
      expect(c.text, c.ua).toBe(c.evidence === 'declared' ? 'not measured' : '100%');
  });

  it.each(CASES)(
    'refused audit, line 1: under the headline, the pages read and not the pages tested: %s',
    (_name, shape) => {
      const { doc, said } = refused(shape);
      expect(text(doc.querySelector('[data-v2-decision-coverage]'))).toBe('Read 6 of 2,473 pages');
      expect(said).not.toMatch(/Tested 0 of|across 0 groups/);
    },
  );

  it.each(CASES)(
    'refused audit, line 2: crawler tests that did not run were not tested: %s',
    (_name, shape) => {
      const { doc, said } = refused(shape);
      expect(text(doc.querySelectorAll('[data-v2-jobs] li')[1])).toBe(
        shape.tested ? 'Crawler tests: done, 6 of 6 pages tested' : 'Crawler tests: not tested',
      );
      expect(said).not.toMatch(/not finished|0 of 0/);
    },
  );

  it('refused audit, line 2: crawler tests that ran on some pages keep their count', () => {
    const { view } = refused({ tested: true, reached: 4 });
    expect(view.jobs![1]).toBe('Crawler tests: not finished, 4 of 6 pages tested');
  });

  /** The agent-readiness section as its row draws it, with the fold's words. */
  const signalsRow = ({ doc }: Result) =>
    text(
      [...doc.querySelectorAll('li')].find((li) =>
        text(li.firstElementChild).startsWith('Agent-readiness signals'),
      ),
    );

  it.each(CASES)(
    'refused audit, line 3: the signals are said of what was read, not of the site: %s',
    (_name, shape) => {
      const r = refused(shape);
      const row = signalsRow(r);
      expect(row).toContain('6 pages read');
      expect(row).toContain('Looked for 2 of 7 signals, only in what was read');
      expect(row).toContain('Schema: not found on the pages read.');
      expect(row).toContain('Content Signals: not found in robots.txt.');
      expect(row).toMatch(/Not tested: Web Bot Auth, .*agent skills index\./);
      expect(r.said).not.toMatch(/signals? that counts?|Tested \d of 7 signals|nothing urgent/i);
    },
  );

  it('refused audit, line 3: signals that were not determined were not tested', () => {
    const none = refused({ tested: false, planned: 0, signals: {} });
    expect(none.view.doors[5]).toMatchObject({
      pill: { state: 'neutral', label: 'not tested' },
      coverage: { read: 'No signal was tested' },
    });
    expect(none.view.doors[5]!.body).toMatch(/^Not tested: Schema, Content Signals, /);
    // A signal that does not count towards the grade says nothing of the two that do.
    const other = refused({ tested: false, signals: { llms_txt: 'detected' } });
    expect(other.view.doors[5]!.pill.label).toBe('not tested');
    expect(other.view.doors[5]!.body).toMatch(
      /^llms\.txt: found at its address\. Not tested: Schema, Content Signals, /,
    );
  });

  it('is not how an audit that was not refused is shown', () => {
    const { d, id } = edited('bad-site');
    const view = resultView(d, id, { map: null });
    expect(view.read).toBeNull();
    expect(view.decision.read).toBeNull();
    expect(view.doors.find((x) => x.title === 'Agent-readiness signals')).toMatchObject({
      pill: { label: 'Both signals that count are present' },
      coverage: { read: 'Tested 6 of 7 signals' },
    });
    expect(view.decision.confidence).toMatch(/^Confidence: /);
    expect(view.crawlers?.every((c) => c.tested === undefined) ?? true).toBe(true);
  });
});
