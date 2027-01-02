/**
 * Every score a reader sees beside a letter is one whole number, and it is never a number of another
 * letter's range. An account's own checks store two decimals ("B+ 83.81"); the fixtures mostly hold
 * whole ones, so nothing here showed the decimals until a real account did.
 *
 * Three guards: the rule itself over every score the engine can give, each surface's view function
 * read from records whose scores all have decimals, and an inventory of the places in the source that
 * write a score into text, which fails on a new one.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import type { FixtureDataset } from '@crawlmouse/types/v2';
import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import {
  ACCOUNT_VIEWERS,
  freeFirstViewer,
  SITE_OF,
} from '../../../app/(v2-preview)/v2-preview/_preview/accounts';
import { GRANITEPEAK_SITE } from '../../../app/(v2-preview)/v2-preview/_preview/agency';
import { decemberProof } from '../../fixtures/v2/proof';
import { fixture } from '../fixtures';
import { letterFor, wholeScore } from '../letters';
import { rowText } from '../mail/templates/alert';
import { gradeMovement, SUMMARY_COPY } from '../mail/templates/weekly-summary';
import { stateAt } from '../progress';
import { CHECKS, recording } from '../recordings';
import { clientReportSections } from '../reports/client-report-doc';
import { auditDoc, compareDoc } from '../reports/generate-doc';
import { proofDoc } from '../reports/proof-doc';
import { agencyClientView } from './agency-client';
import { agencyHomeView } from './agency-matrix';
import { alertsView } from './alerts';
import { changesLogView } from './changes-log';
import { clientBeforeAfterView } from './client-before-after';
import { crawlFrame } from './crawl';
import { dashboardView } from './dashboard';
import { proDashboardView } from './dashboard-pro';
import { listedChanges, readable } from './listed-changes';
import { proofFromRecord } from './proof-from-record';
import { proReportsView } from './reports-pro';
import { resultView } from './result';
import { changesView } from './segment/changes';
import { signalsView } from './segment/signals';
import { siteView } from './site';
import { trialEndView, trialEndViewer } from './trial-end';

describe('the rule', () => {
  it('rounds down, so the number is always in the letter’s own range', () => {
    for (let cents = 0; cents <= 10_000; cents++) {
      const score = cents / 100;
      expect(Number.isInteger(wholeScore(score))).toBe(true);
      expect(letterFor(wholeScore(score)), `${score}`).toBe(letterFor(score));
    }
    // To the nearest it would not be: 89.6 is an A-, and 90 is where A starts.
    expect([letterFor(89.6), wholeScore(89.6), letterFor(Math.round(89.6))]).toEqual([
      'A-',
      89,
      'A',
    ]);
  });
});

/** `name` with every stored grade and grade move given decimals: 79 becomes 79.83, and so its text. */
function decimals(name: 'bad-site' | 'clean-site' | 'challenged-site'): FixtureDataset {
  const d = structuredClone(fixture(name));
  const more = (n: number | null) => (n === null ? null : Math.min(99.83, n + 0.83));
  for (const c of d.checks) {
    if (c.technical_seo) c.technical_seo.score = more(c.technical_seo.score);
    if (c.ai_readability && !c.ai_readability.withheld)
      c.ai_readability.total = more(c.ai_readability.total)!;
    if (c.content) c.content.score = more(c.content.score);
    for (const x of c.competitors) {
      if (x.technical_seo) x.technical_seo.score = more(x.technical_seo.score)!;
      if (x.ai_readability) x.ai_readability.score = more(x.ai_readability.score)!;
    }
  }
  const names = { technical_seo: 'Technical SEO', ai_readability: 'AI readability' };
  for (const c of d.changes) {
    for (const g of c.grade_deltas) {
      g.from_score = more(g.from_score)!;
      g.to_score = more(g.to_score)!;
    }
    // As the engine stores it (packages/engine/src/v2/diff/changes.ts), with the record's own scores.
    if (c.subject === 'grade' && c.kind === 'changed')
      c.summary = c.grade_deltas
        .map(
          (g) =>
            `${names[g.grade]} ${g.from_grade} → ${g.to_grade} (${g.from_score} → ${g.to_score})`,
        )
        .join('; ');
  }
  return d;
}

const LATEST = 'c0000000-0000-4000-8000-000000000006';
const BEFORE = 'c0000000-0000-4000-8000-000000000005';
const { home, withheld: northwind } = ACCOUNT_VIEWERS;
const OPTIONS = { home: 'https://h.test' };
const bad = decimals('bad-site');
const clean = decimals('clean-site');
const agency = decimals('challenged-site');
const moves = bad.changes.filter((c) => c.grade_deltas.length > 0);

const SURFACES: Record<string, () => unknown> = {
  'the dashboard': () => dashboardView(bad, home()),
  'the Free dashboard': () => dashboardView(bad, freeFirstViewer()),
  'the Pro dashboard': () => proDashboardView(bad, home()),
  'the site page': () => siteView(bad, home(), SITE_OF.home),
  'the Changes log': () => changesLogView(bad, home(), {}, '/changes'),
  'the Alerts page': () => alertsView(bad, home()),
  'the Reports page': () => proReportsView(bad, home(), {}, '/reports'),
  'the trial’s last page': () => trialEndView(bad, trialEndViewer(bad, home().accountId)),
  'the client list': () => agencyHomeView(agency, northwind()),
  'the client page': () => agencyClientView(agency, northwind(), GRANITEPEAK_SITE),
  'the before-and-after page': () => clientBeforeAfterView(agency, northwind(), GRANITEPEAK_SITE),
  'the public audit overview': () => resultView(clean, CHECKS.cleanFirstAudit, { map: null }),
  'the audit overview of a re-check': () => resultView(bad, LATEST, { map: null }),
  'the audit’s Changes page': () => changesView(bad, LATEST),
  'the Signals comparison': () => signalsView(bad, CHECKS.badFirstAudit, { competitors: 3 }),
  'the audit report': () => auditDoc({ dataset: bad, checkId: LATEST }, OPTIONS),
  'the comparison report': () =>
    compareDoc({ dataset: bad, checkId: BEFORE }, { dataset: bad, checkId: LATEST }, OPTIONS),
  'the client report': () => clientReportSections(bad, LATEST, BEFORE),
  'the proof report': () => proofFromRecord(decemberProof('America/New_York')),
  'the proof report’s file': () =>
    proofDoc(proofFromRecord(decemberProof('America/New_York')), OPTIONS),
  'the alert mail': () => moves.map(rowText),
  'the weekly mail': () => SUMMARY_COPY.grades(gradeMovement(moves)),
  'the Timeline’s rows': () => listedChanges(bad.changes).map((c) => c.summary),
};

/** A letter with decimals, a move between scores with decimals, one out of 100, or a model's field. */
const RAW =
  /\b[A-F][+-]?(?: · | )\d+\.\d|\d\.\d+ → |→ \d+\.\d|\d\.\d+ ?(?:\/|of) ?100|"(?:score|seo|ai|from|to)":\d+\.\d|[+−]\d+\.\d+ since|"[A-F][+-]?(?: \([a-z]+\))?","\d+\.\d/;
/** A whole score in the same places, so a surface that shows none does not pass for one that does. */
const WHOLE =
  /\b[A-F][+-]?(?: · | )\d+\b|\d → |\d ?(?:\/|of) ?100|"(?:score|seo|ai)":\d+|\["[^"]+","\d+","\d+"\]|"[A-F][+-]?(?: \([a-z]+\))?","\d+"/;

describe('a surface read from scores with decimals', () => {
  it.each(Object.entries(SURFACES))('%s prints them whole', (_, read) => {
    const said = JSON.stringify(read());
    expect(said.match(RAW)?.[0]).toBeUndefined();
    expect(said).toMatch(WHOLE);
  });

  it('the live audit’s reveal prints them whole', () => {
    const rec = structuredClone(recording('bad-site'));
    const end = stateAt(rec.events, Number.MAX_SAFE_INTEGER);
    end.grades!.technical_seo.score = 79.83;
    const check = bad.checks.find((c) => c.id === CHECKS.badFirstAudit)!;
    const frame = crawlFrame(end, { crawlers: check.crawlers } as never);
    expect(frame.grades![0]).toMatchObject({ letter: 'B', score: 79 });
    expect(frame.announcement).toContain('B, 79 of 100');
  });

  it('the pattern finds each form a raw score took', () => {
    for (const s of ['B+ 83.81', 'A · 96.07', '83.81 → 87.5', '87.5 / 100', '"score":93.75'])
      expect(s, s).toMatch(RAW);
  });

  it('a stored summary with no scores keeps its words', () => {
    const row = fixture('bad-site').changes.find((c) => c.subject === 'grade')!;
    expect(readable(row)).toBe(row);
  });
});

/**
 * Where the source writes a field that holds a score (or shares its name) into text, and why each is
 * whole, or that it is the public example, whose decimals wait on the owner. A new one fails: print `wholeScore(x)` or a score from `seoOf`, `aiOf` or a view's own
 * `score`, which are whole already, then add it here. Counts go through `count(`, and a call of
 * `wholeScore(` or `scoreMoveText(` rounds in place, so none of those is listed.
 */
const ALREADY_WHOLE: Record<string, readonly string[]> = {
  // v1's badge of a v1 report, to the nearest whole number as v1's report page prints it.
  'app/embed/[domain]/route.ts': ['verdict.score.toFixed'],
  // A GradeCell (view/checks.ts).
  'components/v2/screens/account/parts.tsx': ['grade.score'],
  // Public example, owner decision pending: Home and Product print the example's AI score with its
  // decimals (F 38.75), from `exampleAiLetter` in view/example-ai.ts and `ai.total` in
  // view/home-story.ts. The next three components and view/product.ts draw those two.
  'components/v2/screens/closing/ClosingGrades.tsx': ['g.score'],
  'components/v2/screens/home/HomeScreen.tsx': [
    // A part of the grade beside its own maximum ("12/40"), with no letter.
    'Math.round((p.score / p.max) * 100)',
    'p.score',
    // A constant in lib/v2/real-audit.ts.
    'real.score',
    'story.ai.total',
    'story.seo.score',
  ],
  'components/v2/screens/product/ProductScreen.tsx': [
    'ai.score',
    'g.technical.score',
    // The log's whole length, a clock time.
    'log.total',
    'p.score',
    'r.ai.score',
    'r.technical.score',
  ],
  // `gradeView` in view/public-report.ts.
  'components/v2/screens/public-report/PublicReportScreen.tsx': ['g.score'],
  // A GradeView (view/result.ts, view/refused.ts).
  'components/v2/screens/result/ResultScreen.tsx': [
    'Math.max(0, Math.min(100, g.score))',
    'g.score',
  ],
  // `seoCard` and `aiCard` in view/site.ts, from a GradeCell.
  'components/v2/screens/site/SiteScreen.tsx': ['g.score'],
  'lib/v2/reports/generate-doc.ts': ['g.score'],
  // `gradeViews` in the same file.
  'lib/v2/view/crawl.ts': ['g.score'],
  // GradeCells, each of them.
  'lib/v2/view/dashboard-pro.ts': ['a.score', 'b.score', 'g.score', 'seo.score'],
  // Public example, owner decision pending (view/example-ai.ts, view/home-story.ts).
  'lib/v2/view/product.ts': ['ai.score', 'technicalOf(check).score'],
  'lib/v2/view/public-report.ts': ["c.total === 1 ? 'page' : 'pages'", 'g.score'],
  'lib/v2/view/reports-pro.ts': ['g.score', 'seo.score'],
  'lib/v2/view/site.ts': ['move(was.score, g.score)'],
};

const WEB = join(__dirname, '../../..');
const FIELD = String.raw`\.(?:score|total|from_score|to_score|fromScore|toScore)\b`;
const WRITES = [
  // `${x.score}` in a template, `{x.score}` as an element's text, String(x.score), x.score.toFixed(
  new RegExp(String.raw`\$\{([^{}\x60]*${FIELD}!?[^{}\x60]*)\}`, 'g'),
  new RegExp(String.raw`(?<=[>\s])\{([^{}\x60;:]*${FIELD}!?[^{}\x60;:]*)\}(?!\x60)`, 'g'),
  new RegExp(String.raw`\bString\(([^()]*${FIELD}!?)\)`, 'g'),
  new RegExp(String.raw`([\w.!?]*${FIELD}!?\.toFixed)\(`, 'g'),
];
const ROUNDED = /^(?:wholeScore|scoreMoveText|count|n|capitalise|numberWord|plural)\(/;

function sources(dir: string): string[] {
  return readdirSync(join(WEB, dir), { withFileTypes: true }).flatMap((e) => {
    const path = `${dir}/${e.name}`;
    if (e.isDirectory()) return /preview|test-support|fixtures/.test(e.name) ? [] : sources(path);
    return /\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name) ? [path] : [];
  });
}

/** v1's pages print their own way and are replaced by v2's; `V2_REWRITES` has the list. */
const V1_PAGES = /^app\/(?:top|compare|audit\/\[id\]\/[A-Za-z]+\.tsx|r|api\/audits)\//;

describe('the source', () => {
  it('writes no score into text but where it is known to be whole, or is the public example', () => {
    const found: Record<string, string[]> = {};
    for (const file of ['lib/v2', 'components/v2', 'app'].flatMap(sources)) {
      if (V1_PAGES.test(file)) continue;
      const text = readFileSync(join(WEB, file), 'utf8');
      const seen = WRITES.flatMap((w) => [...text.matchAll(w)])
        .map((m) => m[1]!.replace(/\s+/g, ' ').trim())
        .filter((e) => !ROUNDED.test(e));
      if (seen.length) found[relative(WEB, join(WEB, file))] = [...new Set(seen)].sort();
    }
    expect(found).toEqual(ALREADY_WHOLE);
  });
});
