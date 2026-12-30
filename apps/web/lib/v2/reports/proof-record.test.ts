/** Issue #647: a proof report's record from an account's stored rows. */
import type { Change, Check, Fix, FixEvent, Report, Site } from '@crawlmouse/types/v2';
import { describe, expect, it } from 'vitest';
import { fixture } from '../fixtures';
import type { AccountView } from '../view/account';
import { proofFromRecord } from '../view/proof-from-record';
import type { ProofEvidence, StoredIncident, StoredLook } from './proof-evidence';
import {
  isProofId,
  listedReports,
  proofMonth,
  proofMonths,
  proofRecord,
  type ProofMonth,
} from './proof-record';

const ZONE = 'America/Indiana/Indianapolis';
const NOW = '2026-12-10T15:00:00.000Z';
const SITE = '50000000-0000-4000-8000-000000000001';
const OTHER = '50000000-0000-4000-8000-000000000002';
const base = fixture('bad-site');
const CHECK = base.checks.find((c) => c.status === 'finished' && c.coverage)!;
const FIX = base.fixes[0]!;

const seo = (score: number, grade: string): Check['technical_seo'] => ({
  ...CHECK.technical_seo!,
  score,
  grade: grade as 'A',
  refusal: { refused: false, triggers: [], confidenceCapped: false, unevaluable: [] },
});
const ai = (total: number | null, grade: string | null): Check['ai_readability'] =>
  ({ ...CHECK.ai_readability!, withheld: total === null, total, grade }) as Check['ai_readability'];

const check = (id: string, at: string, over: Partial<Check> = {}): Check => ({
  ...CHECK,
  id,
  site_id: SITE,
  status: 'finished',
  finished_at: at,
  technical_seo: seo(70, 'B-'),
  ai_readability: ai(60, 'C'),
  ...over,
});
const site = (id: string, created_at = '2026-09-01T12:00:00.000Z'): Site =>
  ({ ...base.sites[0]!, id, host: `${id === SITE ? 'one' : 'two'}.example`, created_at }) as Site;

const FIRST = check('c1', '2026-12-02T11:00:00.000Z');
const LAST = check('c2', '2026-12-09T11:00:00.000Z', {
  technical_seo: seo(83.99, 'B+'),
  ai_readability: ai(88, 'A-'),
});

interface Rows {
  sites: Site[];
  checks: Check[];
  fixes: Fix[];
  fix_events: FixEvent[];
  changes: Change[];
  reports: Report[];
}
const view = (rows: Partial<Rows> = {}, over: Partial<AccountView> = {}): AccountView =>
  ({
    d: {
      sites: [site(SITE)],
      checks: [FIRST, LAST],
      fixes: [],
      fix_events: [],
      changes: [],
      reports: [],
      ...rows,
    },
    account: { timezone: ZONE },
    now: NOW,
    tier: 'pro',
    ...over,
  }) as unknown as AccountView;

const NOTHING: ProofEvidence = { looks: [], incidents: [], watchList: 0 };
const month = (v: AccountView, m = '2026-12'): ProofMonth => proofMonth(v, `${SITE}-${m}`)!;
const report = (
  v: AccountView,
  e: Partial<ProofEvidence> = {},
  m = '2026-12',
  changes: readonly Change[] = v.d.changes,
) => proofFromRecord(proofRecord(v, month(v, m), { ...NOTHING, ...e }, changes));

const look = (day: string, over: Partial<StoredLook> = {}): StoredLook => ({
  kind: 'daily_look',
  day,
  started_at: `${day}T10:00:00.000Z`,
  outcome: 'unchanged',
  read_count: 1,
  failed_count: 0,
  ...over,
});
const DAYS = ['01', '02', '03', '04', '05', '06', '07', '08', '09', '10'].map(
  (d) => `2026-12-${d}`,
);

describe('a proof report’s id and month', () => {
  it('is written as a site’s id and a month, and as nothing else', () => {
    expect(isProofId(`${SITE}-2026-12`)).toBe(true);
    for (const id of [SITE, `${SITE}-2026-13`, `${SITE}-2026-1`, `x${SITE}-2026-12`, 'december'])
      expect(isProofId(id)).toBe(false);
  });

  it('is null for a site the view does not hold, and for a month to come', () => {
    expect(proofMonth(view(), `${OTHER}-2026-12`)).toBeNull();
    expect(proofMonth(view(), `${SITE}-2027-01`)).toBeNull();
  });

  it('is read on the account’s clock: 1 December 02:00 UTC is November in Indiana', () => {
    const v = view({ checks: [check('n', '2026-12-01T02:00:00.000Z')] });
    expect(proofMonths(v).map((m) => m.month)).toEqual(['2026-11']);
    expect(month(v, '2026-11').period).toEqual({
      from: '2026-11-01T04:00:00.000Z',
      to: '2026-12-01T04:59:59.999Z',
    });
  });

  it('starts when the site was kept, when that was during the month', () => {
    const v = view({ sites: [site(SITE, '2026-12-02T10:00:00.000Z')] });
    expect(month(v).period.from).toBe('2026-12-02T10:00:00.000Z');
    expect(proofMonth(v, `${SITE}-2026-11`)).toBeNull();
  });

  it('goes back as far as the plan’s history: 90 days on Pro, 12 months on Agency, none on Free', () => {
    const checks = ['2025-12', '2026-01', '2026-09', '2026-10', '2026-12'].map((m) =>
      check(m, `${m}-08T12:00:00.000Z`),
    );
    const rows = { checks, sites: [site(SITE, '2025-06-01T00:00:00.000Z')] };
    const months = (tier: AccountView['tier']) =>
      proofMonths(view(rows, { tier })).map((m) => m.month);
    expect(months('pro')).toEqual(['2026-12', '2026-10']);
    expect(months('agency')).toEqual(['2026-12', '2026-10', '2026-09', '2026-01']);
    expect(months('free')).toEqual([]);
    expect(proofMonth(view(rows), `${SITE}-2026-09`)).toBeNull();
  });
});

describe('the grades', () => {
  const NOVEMBER = '2026-11-29T11:00:00.000Z';
  const before = (over: Partial<Check> = {}) =>
    check('c0', NOVEMBER, { technical_seo: seo(55, 'D'), ai_readability: ai(20, 'F'), ...over });
  const stands = (p: ReturnType<typeof report>) =>
    p.stands.rows.slice(0, 2).map((r) => [r.value, r.note]);
  const NONE_EARLIER = 'The site’s history holds no earlier full audit to compare with.';

  it('go from the last check before the month to its last', () => {
    const older = check('c-1', '2026-11-15T11:00:00.000Z');
    const p = report(view({ checks: [LAST, before(), older, FIRST] }));
    expect(p.title).toBe(
      'In December, one.example went from F to A- for AI readability, and no fix was proven.',
    );
    expect(stands(p)).toEqual([
      ['B+ 83.99', 'was D 55.0 on Sun 29 Nov'],
      ['A- 88.0', 'was F 20.0 on Sun 29 Nov'],
    ]);
    expect(p.chart!.ai).toEqual([20, 60, 88]);
    expect(p.lead).toBe('It covers Tue 1 Dec to Thu 10 Dec.');
    // One check in the month is enough, and another site's is no baseline.
    expect(stands(report(view({ checks: [before(), LAST] })))[1]![1]).toBe(
      'was F 20.0 on Sun 29 Nov',
    );
    const others = view({ checks: [before({ site_id: OTHER }), LAST] });
    expect(report(others).lead).toContain(NONE_EARLIER);
  });

  it('leave out a check before the month that is older than the plan’s history', () => {
    // Pro reads 90 days back from 10 December: to 11 September.
    const at = (day: string) => {
      const checks = [check('old', `${day}T12:00:00.000Z`), LAST];
      return report(view({ checks }));
    };
    expect(at('2026-09-10').lead).toContain(NONE_EARLIER);
    expect(stands(at('2026-09-10'))[1]).toEqual(['A- 88.0', null]);
    expect(stands(at('2026-09-12'))[1]).toEqual(['A- 88.0', 'was C 60.0 on Sat 12 Sept']);
  });

  it('with one check and none before it say there is nothing earlier to compare with', () => {
    const p = report(view({ checks: [LAST] }));
    expect(p.title).toContain('one.example was graded A- for AI readability');
    expect(p.lead).toBe(`It covers Tue 1 Dec to Thu 10 Dec. ${NONE_EARLIER}`);
    expect(stands(p)).toEqual([
      ['B+ 83.99', null],
      ['A- 88.0', null],
    ]);
    expect(p.chart).toBeNull();
  });

  it('are not compared with a check before the month graded at another version', () => {
    const other = before({ grade_version: '1.0.0' });
    const p = report(view({ checks: [other, FIRST, LAST] }));
    expect(stands(p)[1]).toEqual(['A- 88.0', 'was C 60.0 on Wed 2 Dec']);
    expect(p.chart!.ai).toEqual([60, 88]);
    const changed =
      'How grades are worked out changed after the full audit on Sun 29 Nov, so a grade is compared only from';
    expect(p.notMeasured).toContain(`${changed} Wed 2 Dec.`);
    // With one check in the month there is an earlier one, so it is not said that there is none.
    const one = report(view({ checks: [other, LAST] }));
    expect(stands(one)[1]).toEqual(['A- 88.0', null]);
    expect(one.lead).toBe('It covers Tue 1 Dec to Thu 10 Dec.');
    expect(one.notMeasured).toContain(`${changed} Wed 9 Dec.`);
  });

  it('withheld before the month are no number: the first one given after it is compared', () => {
    const withheld = before({ ai_readability: ai(null, null) });
    const p = report(view({ checks: [withheld, FIRST, LAST] }));
    expect(stands(p)).toEqual([
      ['B+ 83.99', 'was D 55.0 on Sun 29 Nov'],
      ['A- 88.0', 'was C 60.0 on Wed 2 Dec'],
    ]);
    expect(p.chart!.ai).toEqual([null, 60, 88]);
    expect(p.notMeasured).toContain('AI readability was not graded at 1 of the 3 full audits.');
    const one = report(view({ checks: [withheld, LAST] }));
    expect(stands(one)[1]).toEqual(['A- 88.0', null]);
    expect(one.title).toContain('was graded A- for AI readability');
  });

  it('go from the first check of the month where none came before, with no rounding into another letter', () => {
    const p = report(view());
    expect(p.title).toBe(
      'In December, one.example went from C to A- for AI readability, and no fix was proven.',
    );
    expect(p.stands.rows.map((r) => [r.value, r.note])).toEqual([
      ['B+ 83.99', 'was B- 70.0 on Wed 2 Dec'],
      ['A- 88.0', 'was C 60.0 on Wed 2 Dec'],
      ['not recorded', null],
    ]);
    expect(p.chart!.ai).toEqual([60, 88]);
  });

  it('never show a withheld grade as a number, nor an earlier one as today’s', () => {
    const crawlRefused = {
      ...seo(91, 'A'),
      refusal: {
        refused: true,
        triggers: ['crawl_refused'],
        confidenceCapped: false,
        unevaluable: [],
      },
    } as Check['technical_seo'];
    const last = { ...LAST, ai_readability: ai(null, null), technical_seo: crawlRefused };
    const p = report(view({ checks: [FIRST, last] }));
    expect(p.stands.rows.map((r) => [r.value, r.note]).slice(0, 2)).toEqual([
      ['not graded', 'last graded B- 70.0 on Wed 2 Dec'],
      ['not graded', 'last graded C 60.0 on Wed 2 Dec'],
    ]);
    expect(p.title).toContain('was not graded for AI readability at its last full audit');
    expect(p.chart!.seo).toEqual([70, null]);
    expect(JSON.stringify(p)).not.toContain('91');
    expect(p.notMeasured).toContain('AI readability was not graded at 1 of the 2 full audits.');
  });

  it('are not compared across two grade versions, and the report says so', () => {
    const p = report(view({ checks: [FIRST, { ...LAST, grade_version: '9.9.9' }] }));
    expect(p.title).toContain('one.example was graded A- for AI readability');
    expect(p.stands.rows[1]!.note).toBeNull();
    expect(p.notMeasured.join(' ')).toContain('a grade is compared only from Wed 9 Dec.');
  });

  it.each([
    ['at all', []],
    ['but one before it', [before()]],
  ])('of a month with no check %s are not claimed', (_, checks) => {
    const p = report(view({ checks }));
    expect(p.title).toBe('In December, no full audit of one.example was run.');
    expect(p.chart).toBeNull();
    expect(p.chartNote).toBe('No full audit was run in this period, so there is no grade to draw.');
    expect(p.notMeasured[0]).toBe('No full audit was run, so no grade was measured.');
  });
});

describe('the fixes proven', () => {
  const fix = { ...FIX, id: 'f1', site_id: SITE, title: 'Link the orphans', affected_pages: 17 };
  const event = (kind: FixEvent['kind'], at: string, check_id = 'c2') =>
    ({ id: `${kind}${at}`, fix_id: 'f1', kind, at, check_id }) as FixEvent;
  const proven = event('verified', '2026-12-09T11:00:00.000Z');
  const rows = (fix_events: FixEvent[], more: Partial<Rows> = {}) =>
    view({ fixes: [fix], fix_events, ...more });

  it('say how many pages each affected, and that none still shows it', () => {
    expect(report(rows([proven])).fixes).toEqual([
      {
        key: 'f1',
        fix: 'Link the orphans',
        before: '17 pages affected',
        after: 'No affected page still shows it',
        proven: 'Wed 9 Dec',
      },
    ]);
  });

  it('leave out one found again in the month, and one a re-check could not measure', () => {
    const again = event('reopened', '2026-12-10T11:00:00.000Z');
    expect(report(rows([again, proven])).fixes).toEqual([]);
    const unsure = event('unable_to_verify', '2026-12-10T11:00:00.000Z');
    expect(report(rows([unsure])).fixes).toEqual([]);
    expect(report(rows([unsure, proven])).fixes).toHaveLength(1);
  });

  it('leave out another site’s, and one proven in another month', () => {
    expect(report(rows([proven], { fixes: [{ ...fix, site_id: OTHER }] })).fixes).toEqual([]);
    expect(report(rows([event('verified', '2026-11-20T11:00:00.000Z')])).fixes).toEqual([]);
  });

  it('take a past month’s count from its own change row once the fix was found again', () => {
    const [n1, n2] = ['2026-11-05', '2026-11-20'].map((d, i) =>
      check(`n${i}`, `${d}T11:00:00.000Z`),
    );
    const events = [
      event('verified', '2026-11-20T11:00:00.000Z', 'n1'),
      event('reopened', '2026-12-09T11:00:00.000Z'),
    ];
    const row = {
      fix_id: 'f1',
      check_id: 'n1',
      kind: 'resolved',
      subject: 'orphans',
      pages_affected: 4,
    };
    const checks = [n1!, n2!, FIRST, LAST];
    const known = rows(events, { checks, changes: [row as Change] });
    expect(report(known, {}, '2026-11').fixes[0]).toMatchObject({ before: '4 pages affected' });
    expect(report(rows(events, { checks }), {}, '2026-11').fixes[0]).toMatchObject({
      before: 'Found by a full audit',
      after: 'Not found at the re-check',
    });
  });
});

describe('the days watched', () => {
  const watched = (looks: StoredLook[], v = view()) => {
    const p = report(v, { looks });
    return [
      p.stands.rows[2]!.value,
      ...p.notMeasured.filter((l) => /look|robots\.txt was/.test(l)),
    ];
  };

  it('are the days a look read the site, of the days in the period', () => {
    expect(watched(DAYS.map((d) => look(d)))).toEqual(['10 of 10 days']);
  });

  it('leave out a day whose look failed, by name; with many, by count', () => {
    const failed = { outcome: 'failed' };
    const looks = DAYS.map((d) => look(d, d === '2026-12-05' ? failed : {}));
    expect(watched(looks)).toEqual([
      '9 of 10 days',
      'No look that read the site is recorded on Sat 5 Dec.',
    ]);
    // The two full audits read the site on two of the days.
    expect(watched(DAYS.map((d) => look(d, d === '2026-12-05' ? {} : failed)))).toEqual([
      '3 of 9 days',
      'No look that read the site is recorded on 6 of 9 days.',
    ]);
  });

  it('do not count today against the site before today’s look', () => {
    expect(watched(DAYS.slice(0, 9).map((d) => look(d)))).toEqual(['9 of 9 days']);
  });

  it('say which days only robots.txt was read, and count no read that failed', () => {
    const robots = (day: string, read_count: number, failed_count: number) =>
      look(day, { kind: 'hourly_robots_day', read_count, failed_count });
    const looks = [
      ...DAYS.slice(0, 3).map((d) => look(d)),
      ...DAYS.slice(3).map((d) => robots(d, 24, d === '2026-12-04' ? 24 : 3)),
      // Opened and not yet read: the store writes it as unchanged.
      robots('2026-12-04', 0, 0),
    ];
    expect(watched(looks)).toEqual([
      '9 of 10 days',
      'No look that read the site is recorded on Fri 4 Dec.',
      'On 5 days only robots.txt was read.',
    ]);
  });

  it('are not recorded, rather than none, with no look stored', () => {
    expect(watched([])).toEqual([
      'not recorded',
      'No look between full audits is recorded in this period.',
    ]);
  });
});

describe('what the report did not measure', () => {
  it('says what the last audit read, whether one stopped short, and the watch list', () => {
    const coverage = { ...CHECK.coverage!, pages_crawled: 180, pages_discovered: 230 };
    const v = view({ checks: [FIRST, { ...LAST, status: 'partial', coverage }] });
    const lines = report(v, { watchList: 3 }).notMeasured;
    expect(lines).toContain(
      'The last full audit, on Wed 9 Dec, read 180 of the 230 pages it found.',
    );
    expect(lines).toContain('1 of the 2 full audits did not finish every part.');
    expect(lines).toContain('3 pages are on the site’s watch list.');
    expect(report(v, { watchList: null }).notMeasured.join(' ')).not.toContain('watch list');
  });
});

describe('the incidents', () => {
  const incident = (over: Partial<StoredIncident> = {}): StoredIncident => ({
    id: 'i1',
    opened_at: '2026-12-04T10:00:00.000Z',
    closed_at: null,
    close_reason: null,
    five_part: { what_changed: 'robots.txt now blocks GPTBot' },
    ...over,
  });

  it('are said to be none recorded while none is', () => {
    expect(report(view()).incidents).toEqual([]);
  });

  it('carry what changed, and the verdict the incident’s own check measured', () => {
    const crawler = CHECK.crawlers[0]!;
    const changes = [
      {
        incident_id: 'i1',
        ua: crawler.ua,
        check_id: 'c2',
        kind: 'opened',
        detected_at: NOW,
      } as Change,
    ];
    const p = report(view({ changes }), { incidents: [incident()] });
    expect(p.incidents[0]).toMatchObject({
      what: 'robots.txt now blocks GPTBot.',
      verdicts: [crawler.verdict],
      state: { state: 'bad', label: 'Still open' },
    });
    expect(p.lead).toContain(
      'One incident is still open: robots.txt now blocks GPTBot since Fri 4 Dec.',
    );
  });

  it('do not call one that was accepted recovered', () => {
    const closed = { closed_at: '2026-12-05T10:00:00.000Z' };
    const states = (['recovered', 'accepted', 'superseded'] as const).map(
      (close_reason) =>
        report(view(), { incidents: [incident({ ...closed, close_reason })] }).incidents[0]!.state
          .label,
    );
    expect(states).toEqual(['Recovered', 'Marked as intended', 'Replaced by another incident']);
  });

  it('with no five parts stored, say the summary of the change that opened it, a look’s too', () => {
    const change = (kind: string, detected_at: string, summary: string) =>
      ({ incident_id: 'i1', ua: 'GPTBot', check_id: null, kind, detected_at, summary }) as Change;
    const changes = [
      change('resolved', '2026-12-04T09:00:00.000Z', 'Resolved'),
      change('changed', '2026-12-04T12:00:00.000Z', 'Later'),
      change('changed', '2026-12-04T10:00:00.000Z', 'GPTBot: allowed → blocked'),
    ];
    const e = { incidents: [incident({ five_part: null })] };
    expect(report(view(), e, '2026-12', changes).incidents[0]).toMatchObject({
      what: 'GPTBot: allowed → blocked.',
      verdicts: [],
    });
  });

  it('with no description stored, say so', () => {
    const p = report(view(), { incidents: [incident({ five_part: null })] });
    expect(p.incidents[0]!.what).toMatch(/no description of it is stored/);
    expect(p.lead).toContain('One incident is still open since Fri 4 Dec.');
  });
});

describe('the list’s rows', () => {
  it('are each site’s months and the audit reports whose file is stored', () => {
    const r = (id: string, kind = 'audit_pdf') =>
      ({
        id,
        kind,
        status: 'ready',
        site_id: SITE,
        covers_check_ids: ['c1'],
        created_at: '2026-12-03T11:00:00.000Z',
      }) as Report;
    const v = view({
      sites: [site(SITE), site(OTHER)],
      checks: [FIRST, LAST, check('o', '2026-12-10T11:00:00.000Z', { site_id: OTHER })],
      reports: [r('r1'), r('r2'), r('r3', 'raw_export')],
    });
    const months = proofMonths(v);
    const rows = listedReports(
      v,
      months,
      new Map([
        ['r1', 'stored'],
        ['r2', 'pending'],
        ['r3', 'stored'],
      ]),
    );
    expect(rows.map((x) => [x.kind, x.host, x.open])).toEqual([
      ['proof', 'two.example', `/reports/${OTHER}-2026-12`],
      ['proof', 'one.example', `/reports/${SITE}-2026-12`],
      ['audit', 'one.example', '/audit/c1'],
    ]);
    expect(rows[2]).toMatchObject({
      auditedAt: FIRST.finished_at,
      pdf: '/api/report-files/r1/download',
    });
  });
});
