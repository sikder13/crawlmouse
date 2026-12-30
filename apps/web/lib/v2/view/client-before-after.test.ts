/**
 * A client's before-and-after page (issue #541) against challenged-site's granitepeak.example: two
 * results, fix 1 not verifiable and fix 2 marked done. Each case that needs another record edits a
 * copy of the fixture here, in the open.
 */
import type { Check, FixtureDataset } from '@crawlmouse/types/v2';
import { describe, expect, it } from 'vitest';
import { ACCOUNT_VIEWERS } from '../../../app/(v2-preview)/v2-preview/_preview/accounts';
import {
  GRANITEPEAK_SITE,
  KESTREL_ACCOUNT_ID,
} from '../../../app/(v2-preview)/v2-preview/_preview/agency';
import { BEFORE_AFTER_COPY as COPY } from '../copy/client-before-after';
import { fixture } from '../fixtures';
import type { Viewer } from './account';
import { agencyClientView } from './agency-client';
import { aiWithheldLine } from './ai-estimate';
import { estimateRecord, PARTS } from './ai-estimate-records';
import { clientBeforeAfterView, type BeforeAfterView } from './client-before-after';

const d = fixture('challenged-site');
const northwind: Viewer = ACCOUNT_VIEWERS.withheld();
const PINECREST = '50000000-0000-4000-8000-0000000000cb';

const RESULT = new Set<Check['status']>(['finished', 'partial']);
const [first, last] = d.checks
  .filter((c) => c.site_id === GRANITEPEAK_SITE && RESULT.has(c.status))
  .sort((a, b) => Date.parse(a.finished_at!) - Date.parse(b.finished_at!)) as [Check, Check];
const [fix1, fix2] = [1, 2].map(
  (n) => d.fixes.find((f) => f.site_id === GRANITEPEAK_SITE && f.number === n)!,
) as [FixtureDataset['fixes'][number], FixtureDataset['fixes'][number]];

const view = (data: FixtureDataset, viewer = northwind): BeforeAfterView => {
  const page = clientBeforeAfterView(data, viewer, GRANITEPEAK_SITE);
  if (page === null || page.kind === 'first_check') throw new Error(`got ${page?.kind}`);
  return page;
};
const row = (v: BeforeAfterView, key: string) => v.measures.rows.find((r) => r.key === key)!;
const withChecks = (over: (c: Check) => Partial<Check>): FixtureDataset => ({
  ...d,
  checks: d.checks.map((c) => (c.id === first.id || c.id === last.id ? { ...c, ...over(c) } : c)),
});
/** Both checks finished whole, scored 60 then 72.5 for Technical SEO. */
const finished = (over: (c: Check) => Partial<Check> = () => ({})): FixtureDataset =>
  withChecks((c) => ({
    status: 'finished',
    technical_seo: { ...c.technical_seo!, score: c.id === first.id ? 60 : 72.5 },
    ...over(c),
  }));
/** Fix 2 verified by the latest check. */
const verified = (data: FixtureDataset): FixtureDataset => ({
  ...data,
  fixes: data.fixes.map((f) =>
    f.id === fix2.id
      ? {
          ...f,
          status: 'verified_resolved' as const,
          last_state: 'not_detected' as const,
          rank: null,
          first_seen_check_id: first.id,
        }
      : f,
  ),
  fix_events: [
    ...data.fix_events.filter((e) => e.fix_id !== fix2.id),
    {
      id: 'ee000000-0000-4000-8000-000000000541',
      fix_id: fix2.id,
      at: last.finished_at!,
      kind: 'verified' as const,
      check_id: last.id,
    },
  ],
});

it('the fixture holds what these cases stand on: two results and fixes 1 and 2', () => {
  expect(
    d.checks.filter((c) => c.site_id === GRANITEPEAK_SITE && RESULT.has(c.status)),
  ).toHaveLength(2);
  expect([fix1.status, fix2.status]).toEqual(['unable_to_verify', 'marked_done']);
});

describe('a client with two checks', () => {
  it('compares the score, the findings and the fixed items of the two', () => {
    const v = view(verified(finished()));
    expect(v.kind).toBe('compared');
    expect(v.one).toBeNull();
    expect(v.header.title).toBe('Granite Peak Supply, before and after');
    expect(v.measures.beforeLabel).toBe('Before, Sat 24 Oct');
    expect(v.measures.afterLabel).toBe('After, Wed 28 Oct');
    expect(row(v, 'seo')).toMatchObject({
      before: `${first.technical_seo!.grade} 60`,
      after: `${last.technical_seo!.grade} 72.5`,
      change: '+12.5',
    });
    expect(row(v, 'findings')).toMatchObject({ before: '2', after: '1', change: '1 fixed' });
    expect(v.fixed!.rows).toEqual([
      expect.objectContaining({
        key: fix2.id,
        name: `Fix 2 · ${fix2.title}`,
        found: 'Sat 24 Oct',
        verified: 'Wed 28 Oct',
      }),
    ]);
    expect(v.fixed!.rows[0]!.proof.href).toBe(`/audit/${last.id}/fix/${fix2.id}`);
    expect(v.open.rows.map((r) => r.key)).toEqual([fix1.id]);
  });

  it('takes the first result and the latest, with one between them left out', () => {
    const between: Check = {
      ...first,
      id: 'c0000000-0000-4000-8000-000000000541',
      queued_at: new Date(Date.parse(first.finished_at!) + 60_000).toISOString(),
      finished_at: new Date(Date.parse(first.finished_at!) + 120_000).toISOString(),
    };
    const v = view({ ...finished(), checks: [...finished().checks, between] });
    expect(v.header.line).toContain('3 checks with a result');
    expect(row(v, 'seo')).toMatchObject({ change: '+12.5' });
  });

  it.each([
    ['deferred', 'another check is waiting to run'],
    ['queued', 'another check is waiting its turn'],
    ['running', 'another check is running'],
  ] as const)('a check that is %s is said in plain words in the header', (status, words) => {
    const pending = d.checks.find(
      (c) => c.site_id === GRANITEPEAK_SITE && c.status === 'deferred',
    )!;
    const v = view({
      ...d,
      checks: d.checks.map((c) =>
        c.id === pending.id
          ? { ...c, status, started_at: status === 'running' ? c.queued_at : null }
          : c,
      ),
    });
    expect(v.header.line).toBe(`granitepeak.example · 2 checks with a result · ${words}`);
  });

  it('is linked from the client’s page', () => {
    const page = agencyClientView(d, northwind, GRANITEPEAK_SITE);
    if (page?.kind !== 'client') throw new Error(`got ${page?.kind}`);
    expect(page.grades.compare).toMatchObject({
      label: COPY.link,
      href: `/agency/clients/${GRANITEPEAK_SITE}/before-after`,
    });
  });
});

describe('it does not invent a change the checks do not show', () => {
  it('a fix marked done and not verified is open, not fixed', () => {
    const v = view(finished());
    expect(v.fixed).toMatchObject({ rows: [], empty: COPY.fixed.empty });
    expect(v.open.rows.find((r) => r.key === fix2.id)!.status).toEqual({
      state: 'unverified',
      label: 'marked done, not verified',
    });
  });

  it('a fix verified and then found again is open again, not fixed', () => {
    const base = verified(finished());
    const v = view({
      ...base,
      fixes: base.fixes.map((f) =>
        f.id === fix2.id
          ? { ...f, status: 'reopened' as const, last_state: 'detected' as const, rank: 2 }
          : f,
      ),
      fix_events: [
        ...base.fix_events.map((e) =>
          e.fix_id === fix2.id
            ? { ...e, at: new Date(Date.parse(last.finished_at!) - 60_000).toISOString() }
            : e,
        ),
        {
          id: 'ee000000-0000-4000-8000-000000000542',
          fix_id: fix2.id,
          at: last.finished_at!,
          kind: 'reopened' as const,
          check_id: last.id,
        },
      ],
    });
    expect(v.fixed!.rows).toEqual([]);
    expect(v.open.rows.find((r) => r.key === fix2.id)!.status.label).toBe('open again');
  });

  it('two checks that measured the same say no change', () => {
    const same = finished((c) => ({
      technical_seo: { ...first.technical_seo! },
      coverage: first.coverage && { ...first.coverage },
      grade_version: c.grade_version,
    }));
    const v = view({
      ...same,
      fixes: same.fixes.map((f) =>
        f.site_id === GRANITEPEAK_SITE ? { ...f, first_seen_check_id: first.id } : f,
      ),
    });
    for (const key of ['seo', 'findings', 'pages']) {
      expect(row(v, key).change, key).toBe('no change');
      expect(row(v, key).after, key).toBe(row(v, key).before);
    }
  });

  it('scores graded under different versions are not compared, and it says why', () => {
    const v = view(finished((c) => ({ grade_version: c.id === first.id ? '1.9.9' : '2.0.0' })));
    expect(row(v, 'seo').change).toBe('not compared');
    expect(v.measures.notes).toContain(COPY.notes.grading);
  });

  it('a grade whose crawl did not finish on one of the checks is not compared, and it says why', () => {
    const v = view(
      finished((c) =>
        c.id === last.id
          ? {
              status: 'partial',
              coverage: { ...c.coverage!, jobs: { crawl: false, crawler_tests: true } },
            }
          : {},
      ),
    );
    expect(row(v, 'seo').change).toBe('not compared');
    expect(v.measures.notes).toContain(COPY.notes.unfinished('Wed 28 Oct', ['crawl']));
  });

  it('a withheld AI grade is not compared, and carries its reason', () => {
    expect(last.ai_readability!.withheld).toBeTruthy();
    const v = view(finished());
    expect(row(v, 'ai')).toMatchObject({ after: 'withheld', change: 'not compared' });
    expect(v.measures.notes).toContain(COPY.notes.aiBoth(aiWithheldLine(last)));
  });

  describe('a note that is the same of both checks is said once', () => {
    const aiNotes = (v: BeforeAfterView) =>
      v.measures.notes.filter((n) => n.includes('AI readability') && n !== COPY.notes.estimate);
    const jobs = (over: (c: Check) => { crawl: boolean; crawler_tests: boolean }) =>
      view(
        finished((c) => ({
          status: 'partial',
          coverage: { ...c.coverage!, jobs: over(c) },
        })),
      ).measures.notes.filter((n) => n.includes('did not finish'));

    it('one reason for a withheld AI grade: "On both checks, ..."', () => {
      expect(aiWithheldLine(first)).toBe(aiWithheldLine(last));
      const notes = aiNotes(view(finished()));
      expect(notes).toEqual([
        'On both checks, AI readability was withheld because the site’s edge blocks all automation, so only one of the four scored crawlers could be measured. Access is somewhere between 0 and 30 of 40.',
      ]);
    });

    it('two reasons: one note for each check, by its date', () => {
      const estimate = estimateRecord(PARTS.ANGULAR);
      const notes = aiNotes(
        view(
          finished((c) =>
            c.id === first.id
              ? { ...estimate, without_js: { ...c.without_js!, ...estimate.without_js! } }
              : {},
          ),
        ),
      );
      expect(notes).toHaveLength(2);
      expect(notes[0]).toMatch(/^AI readability, Sat 24 Oct: /);
      expect(notes[1]).toMatch(
        /^On Wed 28 Oct, AI readability was withheld because the site’s edge /,
      );
    });

    it('the same unfinished jobs are said once; different ones, of each check', () => {
      expect(jobs(() => ({ crawl: false, crawler_tests: true }))).toEqual([
        'On both checks, the crawl did not finish, so a grade that reads it is not compared.',
      ]);
      expect(jobs(() => ({ crawl: false, crawler_tests: false }))).toEqual([
        'On both checks, the crawl and the crawler tests did not finish, so a grade that reads either is not compared.',
      ]);
      expect(jobs((c) => ({ crawl: c.id !== first.id, crawler_tests: c.id === first.id }))).toEqual(
        [
          COPY.notes.unfinished('Sat 24 Oct', ['crawl']),
          COPY.notes.unfinished('Wed 28 Oct', ['crawler_tests']),
        ],
      );
    });
  });

  describe('an AI readability grade shown as an estimate (issue #594)', () => {
    const estimate = estimateRecord(PARTS.ANGULAR);
    const given = (total: number): Partial<Check> => ({
      ai_readability: {
        ...estimate.ai_readability!,
        withheld: false,
        withheld_reasons: [],
        grade: 'B',
        total,
      } as Check['ai_readability'],
    });
    const estimated = (c: Check): Partial<Check> => ({
      ...estimate,
      without_js: { ...c.without_js!, ...estimate.without_js! },
    });
    const aiCase = (was: (c: Check) => Partial<Check>, is: (c: Check) => Partial<Check>) =>
      view(finished((c) => (c.id === first.id ? was(c) : is(c))));

    it.each([
      ['given, then estimated', () => given(60), estimated],
      ['estimated, then given', estimated, () => given(60)],
      ['estimated twice', estimated, estimated],
    ])('%s: tagged, not compared, and it says why', (_, was, is) => {
      const v = aiCase(was, is);
      const ai = row(v, 'ai');
      expect(ai.change).toBe('not compared');
      expect([ai.before, ai.after].filter((s) => s!.endsWith(' estimated'))).toHaveLength(
        [was, is].filter((f) => f === estimated).length,
      );
      expect(v.measures.notes).toContain(COPY.notes.estimate);
      const line = /^(AI readability, .+|On both checks, AI readability): Between .+ and /;
      expect(v.measures.notes.some((n) => line.test(n))).toBe(true);
    });

    it('two grades the checks gave are compared', () => {
      const v = aiCase(
        () => given(60),
        () => given(64),
      );
      expect(row(v, 'ai')).toMatchObject({ before: 'B 60', after: 'B 64', change: '+4' });
      expect(v.measures.notes).not.toContain(COPY.notes.estimate);
    });
  });

  it('a finding the first check did not hold is first found since, with a note where the pages read differ', () => {
    const base = finished((c) => ({
      coverage: { ...c.coverage!, pages_crawled: c.id === first.id ? 40 : 96 },
    }));
    const v = view({
      ...base,
      fixes: base.fixes.map((f) =>
        f.site_id === GRANITEPEAK_SITE
          ? { ...f, first_seen_check_id: f.id === fix1.id ? last.id : first.id }
          : f,
      ),
    });
    expect(row(v, 'findings')).toMatchObject({
      before: '1',
      after: '2',
      change: '1 first found since',
    });
    expect(v.measures.notes).toContain(COPY.notes.pages);
  });
});

describe('the open findings, 50 at a time', () => {
  /** granitepeak.example with `n` open findings, ranked 1 to n. */
  const withOpen = (n: number): FixtureDataset => ({
    ...d,
    fixes: [
      ...d.fixes.filter((f) => f.site_id !== GRANITEPEAK_SITE),
      ...Array.from({ length: n }, (_, i) => ({
        ...fix1,
        id: `f0000000-0000-4000-9541-${String(i + 1).padStart(12, '0')}`,
        fingerprint: String(i + 1).padStart(16, '0'),
        number: i + 1,
        rank: i + 1,
        status: 'open' as const,
        last_state: 'detected' as const,
        gone: null,
      })),
    ],
    fix_events: d.fix_events.filter((e) => ![fix1.id, fix2.id].includes(e.fix_id)),
  });
  const page = (n: number, of: number) => {
    const v = clientBeforeAfterView(withOpen(of), northwind, GRANITEPEAK_SITE, {}, { page: n });
    if (v?.kind !== 'compared') throw new Error(`got ${v?.kind}`);
    return v.open;
  };
  const href = (n: number) =>
    `/agency/clients/${GRANITEPEAK_SITE}/before-after?page=${n}#open-findings`;

  it('50 fit one page, with no control', () => {
    expect(page(1, 50).rows).toHaveLength(50);
    expect(page(1, 50).pages).toBeNull();
  });

  it('the first page lists the first 50 and offers more; the title counts them all', () => {
    const open = page(1, 120);
    expect(open.title).toBe(COPY.open.title(120));
    expect(open.rows.map((r) => r.name.split(' · ')[0])).toEqual(
      Array.from({ length: 50 }, (_, i) => `Fix ${i + 1}`),
    );
    expect(open.pages).toMatchObject({
      shown: '1–50 shown, of 120',
      previous: null,
      more: { label: 'Next 50', href: href(2), method: 'get', primary: false },
    });
  });

  it('the last page lists what is left, and offers only the page before', () => {
    expect(page(2, 120).pages!.more).toMatchObject({ label: 'Next 20', href: href(3) });
    const open = page(3, 120);
    expect(open.rows).toHaveLength(20);
    expect(open.pages).toMatchObject({
      shown: '101–120 shown, of 120',
      previous: { label: 'Previous 50', href: href(2) },
      more: null,
    });
  });

  it('a page past the last is the first', () => {
    expect(page(4, 120)).toEqual(page(1, 120));
  });
});

describe('a client with only one check', () => {
  const one = view({
    ...d,
    checks: d.checks.filter((c) => c.site_id !== GRANITEPEAK_SITE || c.id === first.id),
  });

  it('shows that check alone: no after, no change and no fixed list', () => {
    expect(one.kind).toBe('one_check');
    expect(one.measures).toMatchObject({
      title: 'What the one check measured · Sat 24 Oct',
      beforeLabel: 'Result',
      afterLabel: null,
    });
    expect(one.measures.rows.map((r) => [r.after, r.change])).toEqual(
      one.measures.rows.map(() => [null, null]),
    );
    expect(one.fixed).toBeNull();
  });

  it('gives the check’s date once, in the card’s heading (#653)', () => {
    const said = JSON.stringify([one.header, one.one, one.measures]);
    expect(said.split('Sat 24 Oct')).toHaveLength(2);
    expect(one.measures.title).toContain('Sat 24 Oct');
  });

  it('gives the edge as the reason the grade was withheld (#653)', () => {
    expect(one.measures.notes).toEqual([
      'AI readability was withheld because the site’s edge blocks all automation, so only one of the four scored crawlers could be measured. Access is somewhere between 0 and 30 of 40.',
    ]);
  });

  it('keeps a reason that is not the edge after a colon', () => {
    const line = 'On the 14 pages measured, 15% of the text is readable without JavaScript.';
    expect(COPY.notes.aiOne(line)).toBe(`AI readability: ${line}`);
  });

  it('says there is nothing to compare yet, and offers the second check', () => {
    expect(one.one).toMatchObject({
      title: 'There is nothing to compare yet',
      body: COPY.one.body,
      run: { href: `/api/sites/${GRANITEPEAK_SITE}/checks`, method: 'post', primary: true },
    });
  });

  it('is so for a reader who opens it before the second check ran', () => {
    const then = new Date(Date.parse(first.finished_at!) + 60_000).toISOString();
    expect(view(d, { ...northwind, now: then }).kind).toBe('one_check');
  });
});

describe('a client with no page of its own', () => {
  it('no result yet reads as its first check; a site the reader does not hold has none', () => {
    const kestrel: Viewer = { accountId: KESTREL_ACCOUNT_ID, now: d.as_of };
    expect(clientBeforeAfterView(d, kestrel, PINECREST)).toMatchObject({ kind: 'first_check' });
    expect(clientBeforeAfterView(d, northwind, PINECREST)).toBeNull();
  });
});
