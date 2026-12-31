/**
 * S-631: a Technical SEO grade refused for `crawl_refused` shows no letter, score or structure
 * sub-score in any reader. Every check of a fixture is given distinctive scores (they end in .83),
 * and every reader is read three times: graded, refused as a writer will store it (letter, score and
 * structure null), and refused with a letter still stored beside the reason. The last two must be the
 * same, so nothing of what is stored beside the reason is shown, and the first must differ, so the
 * reader does read the grade.
 */
import type { Change, Check, FixtureDataset } from '@crawlmouse/types/v2';
import { describe, expect, it } from 'vitest';
import {
  ACCOUNT_VIEWERS,
  freeFirstViewer,
  SITE_OF,
} from '../../../app/(v2-preview)/v2-preview/_preview/accounts';
import { GRANITEPEAK_SITE } from '../../../app/(v2-preview)/v2-preview/_preview/agency';
import { competitorSnapshot } from '../competitors/snapshot';
import { fixture } from '../fixtures';
import { INITIAL_STATE, stateAt } from '../progress';
import { CHECKS, recording } from '../recordings';
import { clientReportSections } from '../reports/client-report-doc';
import { checkJson } from '../reports/csv';
import { auditDoc, compareDoc } from '../reports/generate-doc';
import { isRefused } from '../sentences';
import { viewAt } from './account';
import { agencyClientView } from './agency-client';
import { agencyHomeView } from './agency-matrix';
import { alertsView } from './alerts';
import { changesLogView } from './changes-log';
import { clientBeforeAfterView } from './client-before-after';
import { crawlFrame } from './crawl';
import { dashboardView } from './dashboard';
import { proDashboardView } from './dashboard-pro';
import { apiSample } from './developers';
import { withoutWithheldSeo } from './listed-changes';
import { proReportsView } from './reports-pro';
import { resultView } from './result';
import { changesView } from './segment/changes';
import { nojsView } from './segment/nojs';
import { signalsView } from './segment/signals';
import { structureView } from './segment/structure';
import { siteView } from './site';

type Stored = 'graded' | 'refused' | 'refused, letter beside it';
type Seo = NonNullable<Check['technical_seo']>;
const SCORE = /\d\d\.83\b/;
const LATEST = 'c0000000-0000-4000-8000-000000000006';
const BEFORE = 'c0000000-0000-4000-8000-000000000005';
const LETTER_MOVED = '90000000-0000-4000-8000-000000000003';
const EMPTY = { score: null, grade: null, site_structure_score: null };

const DELTA: Change['grade_deltas'][number] = {
  grade: 'technical_seo',
  from_score: 81.83,
  to_score: 70.83,
  from_grade: 'B+',
  to_grade: 'B-',
};

/** `t` refused because the site refused the crawl, as the later writer will store it. */
const crawlRefused = (t: Seo): Seo => ({
  ...t,
  ...EMPTY,
  refusal: { ...t.refusal, refused: true, triggers: ['crawl_refused'] },
});

function stored(name: 'bad-site' | 'clean-site' | 'challenged-site', as: Stored): FixtureDataset {
  const d = structuredClone(fixture(name));
  d.checks.forEach((c, i) => {
    if (!c.technical_seo) return;
    const graded: Seo = {
      ...c.technical_seo,
      refusal: { ...c.technical_seo.refusal, refused: false, triggers: [] },
      score: 60.83 + (i % 20),
      grade: i % 2 ? 'B-' : 'C+',
      site_structure_score: 41.2 + (i % 20),
    };
    const refused = crawlRefused(graded);
    c.technical_seo = {
      graded,
      refused,
      'refused, letter beside it': { ...graded, refusal: refused.refusal },
    }[as];
    for (const x of c.competitors) x.technical_seo = { score: 55, grade: 'C-' };
  });
  // The latest check's grade row also names a Technical SEO move.
  const row = d.changes.find((c) => c.id === LETTER_MOVED);
  if (row) {
    row.grade_deltas = [DELTA, ...row.grade_deltas];
    row.summary = `Technical SEO B+ → B- (81.83 → 70.83); ${row.summary}`;
    row.notified ??= d.changes.find((c) => c.notified)!.notified;
  }
  return d;
}

const home = ACCOUNT_VIEWERS.home;
const northwind = ACCOUNT_VIEWERS.withheld;
const OPTIONS = { home: 'https://h.test' };

const READERS: Record<string, (as: Stored) => unknown> = {
  'the result overview': (as) =>
    resultView(stored('clean-site', as), CHECKS.cleanFirstAudit, { map: null }),
  'the result overview of a re-check': (as) =>
    resultView(stored('bad-site', as), LATEST, { map: null }),
  'the public Changes history': (as) =>
    changesView(stored('clean-site', as), CHECKS.cleanFirstAudit),
  'the Changes page of a re-check': (as) => changesView(stored('bad-site', as), LATEST),
  'the Structure page': (as) =>
    structureView(stored('clean-site', as), CHECKS.cleanFirstAudit, {}, null),
  'the Without JavaScript page’s next link': (as) =>
    nojsView(stored('clean-site', as), CHECKS.cleanFirstAudit).frame.next,
  'the Signals comparison': (as) =>
    signalsView(stored('bad-site', as), CHECKS.badFirstAudit, { competitors: 3 }),
  'the dashboard': (as) => dashboardView(stored('bad-site', as), home()),
  'the Free dashboard': (as) => dashboardView(stored('bad-site', as), freeFirstViewer()),
  'the Pro dashboard': (as) => proDashboardView(stored('bad-site', as), home()),
  'the client list': (as) => agencyHomeView(stored('challenged-site', as), northwind()),
  'the client page': (as) =>
    agencyClientView(stored('challenged-site', as), northwind(), GRANITEPEAK_SITE),
  'the client before-and-after page': (as) =>
    clientBeforeAfterView(stored('challenged-site', as), northwind(), GRANITEPEAK_SITE),
  'the site page': (as) => siteView(stored('bad-site', as), home(), SITE_OF.home),
  'the Changes log': (as) => changesLogView(stored('bad-site', as), home(), {}, '/changes'),
  'the Alerts page': (as) => alertsView(stored('bad-site', as), home()),
  'the Reports page': (as) => proReportsView(stored('bad-site', as), home(), {}, '/reports'),
  'the audit report': (as) =>
    auditDoc({ dataset: stored('bad-site', as), checkId: LATEST }, OPTIONS),
  'the comparison report': (as) => {
    const dataset = stored('bad-site', as);
    return compareDoc({ dataset, checkId: BEFORE }, { dataset, checkId: LATEST }, OPTIONS);
  },
  'the client report': (as) => clientReportSections(stored('bad-site', as), LATEST, BEFORE),
  'the raw JSON export': (as) =>
    JSON.parse(checkJson(stored('clean-site', as), CHECKS.cleanFirstAudit)),
  'the competitor snapshot': (as) =>
    competitorSnapshot(
      stored('clean-site', as).checks.find((c) => c.id === CHECKS.cleanFirstAudit)!,
      'rival.example',
    ),
  'the developers sample': (as) => apiSample(stored('bad-site', as), LATEST),
};

describe('a Technical SEO grade refused for crawl_refused', () => {
  it.each(Object.entries(READERS))('%s shows no letter and no score', (_, read) => {
    const [graded, refused, withLetter] = (
      ['graded', 'refused', 'refused, letter beside it'] as const
    ).map(read);
    expect(withLetter).toEqual(refused);
    expect(JSON.stringify(refused)).not.toMatch(SCORE);
    expect(JSON.stringify(refused)).not.toMatch(/Technical SEO [A-F][+-]?(?![a-z])/);
    // Without the reason the same reader shows the stored grade, as before.
    expect(graded).not.toEqual(refused);
  });

  it('is said to be withheld where the AI readability grade is', () => {
    const history = (as: Stored) =>
      changesView(stored('clean-site', as), CHECKS.cleanFirstAudit).history[0]!.label;
    expect(history('refused')).toContain('Technical SEO withheld');
    expect(history('graded')).toMatch(/Technical SEO [BC][+-] · \d\d\.83/);
    const own = (as: Stored) =>
      signalsView(stored('bad-site', as), CHECKS.badFirstAudit, {
        competitors: 1,
      }).compared[0]!.rows.find((r) => r.measure === 'Technical SEO')!.own;
    expect(own('refused')).toBe('withheld');
    expect(own('graded')).toMatch(/^[BC][+-] · \d\d\.83$/);
    const card = resultView(stored('clean-site', 'refused'), CHECKS.cleanFirstAudit, {
      map: null,
    }).grades[0];
    expect(card).toMatchObject({ letter: null, score: null, withheld: true });
  });

  it('is withheld on the crawl screen when the stream brings it', () => {
    const { events, host } = recording('clean-site');
    const crawlers = fixture('clean-site').checks.find(
      (c) => c.id === CHECKS.cleanFirstAudit,
    )!.crawlers;
    const frame = (seo: (t: Seo) => Seo) =>
      crawlFrame(
        stateAt(
          events.map((e) =>
            e.type === 'graded' ? { ...e, technical_seo: seo(e.technical_seo) } : e,
          ),
          Infinity,
        ) ?? INITIAL_STATE,
        { domain: host, crawlers },
      ).grades![0];
    expect(frame((t) => t)).toMatchObject({ withheld: false, letter: expect.any(String) });
    for (const seo of [crawlRefused, (t: Seo) => ({ ...t, refusal: crawlRefused(t).refusal })]) {
      expect(frame(seo)).toMatchObject({ withheld: true, letter: null, score: null });
    }
  });
});

describe('a Technical SEO grade that was not given', () => {
  const NOT_GRADED = 'Technical SEO was not graded at this check';
  /** The sentence on the client page and on the site page for a grade refused with `triggers`. */
  const said = (triggers: Seo['refusal']['triggers'] | null) => {
    const d = structuredClone(fixture('challenged-site'));
    for (const c of d.checks) {
      if (c.site_id !== GRANITEPEAK_SITE || !c.technical_seo) continue;
      c.technical_seo =
        triggers === null
          ? null
          : {
              ...c.technical_seo,
              ...EMPTY,
              refusal: { ...c.technical_seo.refusal, refused: true, triggers },
            };
    }
    const page = agencyClientView(d, northwind(), GRANITEPEAK_SITE);
    if (page?.kind !== 'client') throw new Error('expected the client page');
    const line = page.grades.cards[0].withheld;
    expect(siteView(d, northwind(), GRANITEPEAK_SITE).grades.cards[0].withheld).toBe(line);
    return line;
  };

  it.each([
    ['crawl_refused', 'the site refused the crawl'],
    ['nothing_read', 'no page of the site could be read'],
    [
      'too_few_gradeable_after_exclusion',
      'fewer than five of the pages read are content pages we grade',
    ],
    ['site_too_small_to_measure', 'the site has fewer than five pages we can grade'],
    ['too_few_gradeable_pages', 'the crawl stopped before it read five pages we can grade'],
    ['no_observed_links', 'no internal link was found between the pages we grade'],
  ] as const)('says why, from the reason stored with it: %s', (trigger, why) => {
    expect(said([trigger])).toBe(`${NOT_GRADED}: ${why}.`);
  });

  it('says the first cause of several, and no cause where none is stored', () => {
    expect(said(['no_observed_links', 'nothing_read'])).toBe(
      `${NOT_GRADED}: no page of the site could be read.`,
    );
    expect(said([])).toBe(`${NOT_GRADED}.`);
    expect(said(null)).toBe(`${NOT_GRADED}.`);
  });
});

describe('a crawl the site refused, stored before the reason exists', () => {
  /** The audit in issue #631: refused, unkept, Technical SEO B- 70.8 and structure 68 stored. */
  function shown(seo: (t: Seo) => Seo = (t) => t) {
    const d = structuredClone(fixture('clean-site'));
    const c = d.checks.find((x) => x.id === CHECKS.cleanFirstAudit)!;
    c.coverage!.stopped = {
      page_cap: 500,
      at_cap: false,
      time_ran_out: false,
      site_stopped: true,
      refused: true,
    };
    expect(isRefused(c)).toBe(true);
    c.technical_seo = seo({
      ...c.technical_seo!,
      grade: 'B-',
      score: 70.8,
      site_structure_score: 68,
    });
    return {
      history: changesView(d, c.id).history[0]!.label,
      structure: structureView(d, c.id, {}, null).headline.pill.label,
      next: nojsView(d, c.id).frame.next.label,
      json: JSON.parse(checkJson(d, c.id)).check.technical_seo,
    };
  }

  it('keeps its stored letter and structure score; with the reason stored it does not', () => {
    expect(shown()).toMatchObject({
      history: expect.stringContaining('Technical SEO B- · 70.8'),
      structure: '68 / 100',
      next: 'Next: Site structure · 68',
      json: { grade: 'B-', score: 70.8, site_structure_score: 68 },
    });
    expect(shown(crawlRefused)).toMatchObject({
      history: expect.stringContaining('Technical SEO withheld'),
      structure: 'not graded',
      next: 'Next: Site structure · not graded',
      json: EMPTY,
    });
  });
});

describe('a change row that names no check', () => {
  it('is on no account screen, and the rows that name one stay', () => {
    const d = structuredClone(fixture('bad-site'));
    const kept = viewAt(d, home()).d.changes;
    expect(kept.length).toBeGreaterThan(0);
    d.changes.push({ ...structuredClone(d.changes[0]!), id: 'no-check', check_id: null });
    expect(viewAt(d, home()).d.changes).toEqual(kept);
  });
});

describe('withoutWithheldSeo', () => {
  const AI = { ...DELTA, grade: 'ai_readability' as const };
  const row = (over: Partial<Change>): Change => ({
    ...structuredClone(fixture('bad-site').changes.find((c) => c.id === LETTER_MOVED)!),
    check_id: 'now',
    previous_check_id: 'before',
    ...over,
  });
  const check = (id: string, ...triggers: string[]) => ({
    id,
    technical_seo: { refusal: { triggers } },
  });

  it.each([
    ['the check', [check('now', 'crawl_refused'), check('before')]],
    ['the check it is compared with', [check('now'), check('before', 'crawl_refused')]],
  ])('drops the Technical SEO move when the crawl of %s was refused', (_, checks) => {
    const only = row({ grade_deltas: [DELTA], summary: 'Technical SEO B+ → B- (81.83 → 70.83)' });
    expect(withoutWithheldSeo([only], checks)).toEqual([]);
    const both = row({ grade_deltas: [DELTA, AI], summary: 'both' });
    expect(withoutWithheldSeo([both], checks)).toEqual([
      { ...both, grade_deltas: [AI], summary: 'AI readability B+ → B- (81.83 → 70.83)' },
    ]);
    // A row of another subject is a change in its own right, and keeps its words.
    const fix = row({ kind: 'resolved', subject: 'orphans', grade_deltas: [DELTA], summary: 'x' });
    expect(withoutWithheldSeo([fix], checks)).toEqual([{ ...fix, grade_deltas: [] }]);
    const ai = row({ grade_deltas: [AI] });
    expect(withoutWithheldSeo([ai], checks)).toEqual([ai]);
  });

  it('keeps every row when neither check has the reason, or another check has it', () => {
    const rows = [row({ grade_deltas: [DELTA] })];
    for (const checks of [
      [check('now'), check('before', 'nothing_read')],
      [check('other', 'crawl_refused')],
      [{ id: 'now', technical_seo: null }],
    ]) {
      expect(withoutWithheldSeo(rows, checks)).toEqual(rows);
    }
  });

  it('keeps a row that names no check, or none before it', () => {
    const rows = [row({ grade_deltas: [DELTA], check_id: null, previous_check_id: null })];
    expect(withoutWithheldSeo(rows, [check('now', 'crawl_refused')])).toEqual(rows);
  });
});
