import type { Check, FixEvent } from '@crawlmouse/types/v2';
import { PDFPage } from 'pdf-lib';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TICKET_COPY } from '../copy/ticket';
import { fixture, type ViewDataset } from '../fixtures';
import {
  CLIENT_REPORT_COPY as C,
  clientReportSections,
  clientSectionsOf,
  fixesVerifiedBetween,
  gradeSentence,
  gradeTrend,
  summarySentences,
  TREND_CHECKS,
  withClientSections,
} from './client-report-doc';
import type { ReportDoc } from './generate';
import { baselineDoc } from './generate-doc';
import { renderPdf } from './pdf';

/**
 * The bad-site fixture: site 1 has six checks (Technical SEO B 79, B 79, B+ 80, B+ 80, B+ 80, B 79)
 * and a fix marked done then reopened at its fourth; site 2 has two checks (B 79, B+ 84) and a fix
 * marked done, then verified by its second.
 */
const BAD = fixture('bad-site') as ViewDataset;
const c = (n: string) => `c0000000-0000-4000-8000-0000000000${n}`;
const S1 = ['01', '02', '03', '04', '05', '06'].map(c);
const [S2A, S2B] = [c('0b'), c('0c')];
const VERIFIED_FIX = 'f0000000-0000-4000-8000-000000000014';
const check = (d: ViewDataset, id: string) => d.checks.find((x) => x.id === id)!;

/** The fixture with a check of site 2 added after its last, at `day` of November. */
function withLaterCheck(d: ViewDataset, id: string, day: number): ViewDataset {
  const base = check(d, S2B);
  const later: Check = {
    ...structuredClone(base),
    id,
    previous_check_id: base.id,
    queued_at: `2026-11-${String(day).padStart(2, '0')}T10:00:00Z`,
    started_at: `2026-11-${String(day).padStart(2, '0')}T10:00:01Z`,
    finished_at: `2026-11-${String(day).padStart(2, '0')}T10:01:00Z`,
  };
  return { ...d, checks: [...d.checks, later] };
}

let events = 0;
type NewEvent<E> = E extends FixEvent ? Omit<E, 'id'> : never;
const event = (e: NewEvent<FixEvent>): FixEvent =>
  ({
    id: `b0000000-0000-4000-8000-0000000009${String((events += 1)).padStart(2, '0')}`,
    ...e,
  }) as FixEvent;

afterEach(() => vi.restoreAllMocks());

describe('the summary (R-1)', () => {
  it('improved: names the grade, up from the last report’s', () => {
    expect(gradeSentence(check(BAD, S2B), check(BAD, S2A))).toBe(
      'The Technical SEO grade is B+ (84 of 100), up from B (79 of 100) at the last report.',
    );
  });

  it('worse: names the grade, down from the last report’s', () => {
    expect(gradeSentence(check(BAD, S1[5]!), check(BAD, S1[4]!))).toBe(
      'The Technical SEO grade is B (79 of 100), down from B+ (80 of 100) at the last report.',
    );
  });

  it('unchanged: the same as at the last report', () => {
    expect(gradeSentence(check(BAD, S1[1]!), check(BAD, S1[0]!))).toBe(
      'The Technical SEO grade is B (79 of 100), the same as at the last report.',
    );
  });

  it('withheld: says the grade was not measured and gives none', () => {
    const now = structuredClone(check(BAD, S1[5]!));
    now.technical_seo = { ...now.technical_seo!, score: null, grade: null };
    const sentence = gradeSentence(now, check(BAD, S1[4]!));
    expect(sentence).toBe(C.gradeNotMeasured);
    expect(sentence).not.toMatch(/\bup\b|\bdown\b|same/);
  });

  it('the last report’s grade withheld: no direction is claimed', () => {
    const was = structuredClone(check(BAD, S1[4]!));
    was.technical_seo = { ...was.technical_seo!, score: null, grade: null };
    expect(gradeSentence(check(BAD, S1[5]!), was)).toBe(
      'The Technical SEO grade is B (79 of 100). It was not measured at the last report, so no change is stated.',
    );
  });

  it('first report: the grade, with nothing to compare it with', () => {
    expect(gradeSentence(check(BAD, S1[0]!), null)).toBe(
      'The Technical SEO grade is B (79 of 100). There is no earlier report’s grade to compare it with.',
    );
  });

  it('names the top open problem in its client words, the coverage, and closes with S-10’s line', () => {
    const lines = summarySentences(BAD, check(BAD, S1[5]!), check(BAD, S1[4]!));
    expect(lines).toHaveLength(4);
    // Rank 1 at that check is the edge rule; its S-10 ticket names it in plain words.
    expect(lines[1]).toBe(
      'The most important open problem: A firewall or CDN rule blocks a crawler (214 pages).',
    );
    expect(lines[2]).toBe('We crawled all 214 discovered pages.');
    expect(lines[3]).toBe(TICKET_COPY.NOT_MEASURED);
    for (const line of lines) expect(line).not.toMatch(/c0000000|f0000000|edge_rule/);
  });

  it('a check with no open problem says so; one with no coverage says it was not measured', () => {
    const now = structuredClone(check(BAD, S2B));
    now.coverage = null;
    const lines = summarySentences(BAD, now, check(BAD, S2A));
    expect(lines[1]).toBe(C.noProblem);
    expect(lines[2]).toBe(C.coverageNotMeasured);
  });
});

describe('fixes shipped since the last report (R-1)', () => {
  it('lists a fix a check in the window verified, with its title, address and date', () => {
    expect(fixesVerifiedBetween(BAD, check(BAD, S2A), check(BAD, S2B))).toEqual([
      {
        fixId: VERIFIED_FIX,
        title: 'Link the 3 orphan pages from their sections',
        where: 'https://nahltech.com/',
        verifiedAt: '2026-10-30T10:01:30Z',
      },
    ]);
  });

  describe('where: the real address the re-check read, else the template pattern', () => {
    const page = BAD.page_results[0]!;
    /** The verified fix scoped to `/blog/{slug}`, and page rows of the verifying check (`S2B`). */
    function scoped(rows: Array<{ url: string; template_key: string; status_code?: number }>) {
      return {
        ...BAD,
        fixes: BAD.fixes.map((f) =>
          f.id === VERIFIED_FIX ? { ...f, template_key: '/blog/{slug}' } : f,
        ),
        page_results: [
          ...BAD.page_results,
          ...rows.map((r) => ({ ...page, check_id: S2B, status_code: 200, ...r })),
        ],
      } as ViewDataset;
    }
    const whereIn = (d: ViewDataset) =>
      fixesVerifiedBetween(d, check(d, S2A), check(d, S2B)).map((f) => f.where);

    it('one page of the template at the verifying check: its real address', () => {
      const d = scoped([
        { url: 'https://nahltech.com/blog/first', template_key: '/blog/{slug}' },
        { url: 'https://nahltech.com/about', template_key: '/about' },
      ]);
      expect(whereIn(d)).toEqual(['https://nahltech.com/blog/first']);
    });

    it('several pages: the first address, and how many more', () => {
      const d = scoped([
        { url: 'https://nahltech.com/blog/zeta', template_key: '/blog/{slug}' },
        { url: 'https://nahltech.com/blog/alpha', template_key: '/blog/{slug}' },
        { url: 'https://nahltech.com/blog/mid', template_key: '/blog/{slug}' },
      ]);
      expect(whereIn(d)).toEqual(['https://nahltech.com/blog/alpha and 2 more pages']);
    });

    it('no readable page of the template at that check: falls back to the pattern', () => {
      const gone = scoped([
        { url: 'https://nahltech.com/blog/gone', template_key: '/blog/{slug}', status_code: 404 },
      ]);
      expect(whereIn(gone)).toEqual(['https://nahltech.com/blog/{slug}']);
      // Rows of another check do not stand in for the verifying check's.
      const other = scoped([]);
      other.page_results.push({
        ...page,
        check_id: S2A,
        url: 'https://nahltech.com/blog/old',
        template_key: '/blog/{slug}',
      });
      expect(whereIn(other)).toEqual(['https://nahltech.com/blog/{slug}']);
    });

    it('a fix with no template keeps the site’s address', () => {
      expect(whereIn(BAD)).toEqual(['https://nahltech.com/']);
    });
  });

  it('does not list a fix only marked done, nor one a re-check found again', () => {
    // Fix 2 of site 1 was marked done and reopened at the fourth check.
    expect(fixesVerifiedBetween(BAD, check(BAD, S1[2]!), check(BAD, S1[3]!))).toEqual([]);
    const marked: ViewDataset = {
      ...BAD,
      fix_events: [
        ...BAD.fix_events,
        event({
          fix_id: 'f0000000-0000-4000-8000-000000000003',
          at: '2026-10-29T12:41:00Z',
          kind: 'marked_done',
          by_seat_id: null,
        }),
      ],
    };
    expect(fixesVerifiedBetween(marked, check(marked, S1[3]!), check(marked, S1[5]!))).toEqual([]);
  });

  it('leaves out a fix verified before the window opened', () => {
    const d = withLaterCheck(BAD, c('0d'), 6);
    expect(fixesVerifiedBetween(d, check(d, S2B), check(d, c('0d')))).toEqual([]);
  });

  it('leaves out a fix verified in the window and then found again before the report’s check', () => {
    const d = withLaterCheck(BAD, c('0d'), 6);
    const reopened: ViewDataset = {
      ...d,
      fix_events: [
        ...d.fix_events,
        event({
          fix_id: VERIFIED_FIX,
          at: '2026-11-06T10:01:00Z',
          kind: 'reopened',
          check_id: c('0d'),
        }),
      ],
    };
    expect(fixesVerifiedBetween(reopened, check(d, S2A), check(d, c('0d')))).toEqual([]);
  });

  it('says so when none was verified, and with no earlier report says there is none to count from', () => {
    const none = clientReportSections(BAD, S1[5]!, S1[4]!)[1]!;
    expect(none.blocks).toEqual([
      { type: 'text', text: 'No fixes were verified since the last report.' },
    ]);
    const first = clientReportSections(BAD, S1[0]!, null)[1]!;
    expect(first.blocks).toEqual([{ type: 'text', text: C.noEarlierReport }]);
  });
});

describe('the grade trend (R-1)', () => {
  it('one check: no trend yet', () => {
    expect(gradeTrend(BAD, check(BAD, S1[0]!))).toHaveLength(1);
    const trend = clientReportSections(BAD, S1[0]!, null)[2]!;
    expect(trend.blocks).toEqual([{ type: 'text', text: 'First report: no trend yet.' }]);
  });

  it('two checks: both, oldest first, as a table', () => {
    const trend = clientReportSections(BAD, S2B, S2A)[2]!;
    expect(trend.blocks).toEqual([
      {
        type: 'table',
        caption: 'The last 2 checks, oldest first',
        columns: ['Checked', 'Technical SEO', 'AI readability'],
        rows: [
          ['26 Oct 2026, 19:01 UTC', 'B (79 of 100)', expect.stringMatching(/^A \(\d+ of 100\)$/)],
          ['30 Oct 2026, 10:01 UTC', 'B+ (84 of 100)', expect.stringMatching(/^A \(\d+ of 100\)$/)],
        ],
      },
    ]);
  });

  it('more than six checks: the last six, and none after the report’s check', () => {
    let d = BAD;
    for (const [i, day] of [6, 7, 8, 9, 10, 11].entries()) d = withLaterCheck(d, c(`d${i}`), day);
    const rows = gradeTrend(d, check(d, c('d4')));
    expect(rows).toHaveLength(TREND_CHECKS);
    expect(rows.map((r) => r.checkId)).toEqual([S2B, c('d0'), c('d1'), c('d2'), c('d3'), c('d4')]);
  });

  it('a grade that was not measured reads “not measured”', () => {
    const d = structuredClone(BAD);
    const now = check(d, S2B);
    now.technical_seo = { ...now.technical_seo!, score: null, grade: null };
    expect(gradeTrend(d, now).at(-1)!.technicalSeo).toBe('not measured');
  });
});

describe('the client report document (R-1)', () => {
  // The comparison a client report is built on, as `compareDoc` heads it (site 2's checks carry
  // too little for the audit's own views, so the rest of the comparison is left out here).
  const base: ReportDoc = {
    title: 'Before and after',
    lines: ['nahltech.com'],
    sections: [{ heading: 'Grades', blocks: [] }],
    notMeasured: [],
    footer: { text: 'Checked with Crawlmouse', href: 'https://crawlmouse.com/' },
  };
  const doc = withClientSections(base, BAD, S2B, S2A);

  it('keeps the document’s own sections after the three, unchanged', () => {
    const site1 = baselineDoc(
      { dataset: BAD, checkId: S1[0]! },
      { home: 'https://crawlmouse.com/' },
    );
    const made = withClientSections(site1, BAD, S1[0]!, null);
    expect(made.sections.slice(3)).toEqual(site1.sections);
    expect({ ...made, sections: [] }).toEqual({ ...site1, sections: [] });
  });

  it('opens with the summary, the fixes shipped and the trend, in that order after the title', () => {
    expect(doc.sections.slice(0, 3).map((s) => s.heading)).toEqual([
      'Summary',
      'Fixes shipped since the last report',
      'Grade trend',
    ]);
    expect(doc.sections[3]!.heading).toBe('Grades');
  });

  it('reads back as the mail shows it; a document made before R-1 has none', () => {
    const s = clientSectionsOf(doc)!;
    expect(s.summary).toHaveLength(4);
    expect(s.fixes!.rows).toEqual([
      [
        'Link the 3 orphan pages from their sections',
        'https://nahltech.com/',
        '30 Oct 2026, 10:01 UTC',
      ],
    ]);
    expect(s.trend!.rows).toHaveLength(2);
    const before: ReportDoc = { ...doc, sections: doc.sections.slice(3) };
    expect(clientSectionsOf(before)).toBeNull();
  });

  it('S-531: a section left out is in neither the document nor what the mail reads back', () => {
    const made = withClientSections(base, BAD, S2B, S2A, ['summary', 'trend']);
    expect(made.sections.map((s) => s.heading)).toEqual([
      'Fixes shipped since the last report',
      'Grades',
    ]);
    expect(clientSectionsOf(made)).toEqual({
      summaryHeading: null,
      summary: [],
      fixes: clientSectionsOf(doc)!.fixes,
      trend: null,
    });
  });

  it('its PDF carries the summary, the fixes and the trend as text', async () => {
    const texts: string[] = [];
    const real = PDFPage.prototype.drawText;
    vi.spyOn(PDFPage.prototype, 'drawText').mockImplementation(function (this: PDFPage, t, o) {
      texts.push(t);
      return real.call(this, t, o);
    });
    const bytes = await renderPdf(doc);
    expect(bytes.length).toBeGreaterThan(0);
    const all = texts.join(' ').replace(/\s+/g, ' ');
    for (const s of [
      'Summary',
      'Fixes shipped since the last report',
      'Grade trend',
      'B+ (84 of 100)',
      'Link the 3 orphan pages',
      'https://nahltech.com/',
      'This check found no open problems.',
    ]) {
      expect(all).toContain(s);
    }
    // In the document's order.
    expect(all.indexOf('Summary')).toBeLessThan(all.indexOf('Fixes shipped'));
    expect(all.indexOf('Fixes shipped')).toBeLessThan(all.indexOf('Grade trend'));
  });
});
