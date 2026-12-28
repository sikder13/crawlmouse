/**
 * What the overview says of an audit the site refused (S-610): one whose crawl ended at six 429s in a
 * row. The pages it read before that cannot stand for the site, so the overview gives no grade, no
 * confidence and no verdict on the site. It says which pages were read, what was tested on them, and
 * the findings they support. `resultView` uses these parts in place of its own for such an audit and
 * for no other.
 */
import type { Check, CrawlerResult, PageResult } from '@crawlmouse/types/v2';
import { siteOf, type ViewDataset } from '../dataset-lookups';
import { listOf, percent } from '../format';
import { EDGE_PILL, isAi, isAllowed, isBlocked, REFUSED_NO_GRADE } from '../sentences';
import { capitalise, count, plural } from '../words';
import { smallSampleWords, type DecisionView } from './decision';
import { jobsOf } from './jobs';
import { AI_READABILITY_LABEL } from './result-constants';
import type { CoverageView, DoorView, GradeView, PillState, ResultView } from './result';
import { SCREEN_SIGNALS, SIGNAL_NAMES, screenSignals, type ScreenSignal } from './screen-signals';
import { shortList, shortUrl, type ShortList } from './segment/links-facts';

const pagesWord = (n: number) => `${count(n)} ${plural(n, 'page', 'pages')}`;

/**
 * The pages read before the refusal: the check's page rows that answered with anything but a 429. Its
 * length is the overview's one count of pages read (the headline's, the crawled line's, the list's).
 * `coverage.pages_crawled` is larger: it also counts the pages that answered 429.
 */
export const pagesRead = (d: ViewDataset, check: Check): PageResult[] =>
  d.page_results.filter((p) => p.check_id === check.id && p.status_code !== 429);

/** A page of the "Pages read" table. */
export interface ReadPage {
  url: string;
  path: string;
  status: number;
}

export interface PagesReadView {
  /** The pages, by clicks from the homepage and then by path; those past the first ten in a fold. */
  pages: ShortList<ReadPage>;
  /** "We read 6 of the 2,473 pages we found. Two…": how many, and how many answered 429 instead. */
  line: string;
  /** Whether those pages gave a finding, and where it is. */
  findings: string;
}

export function pagesReadView(d: ViewDataset, check: Check, findings: number): PagesReadView {
  const { host } = siteOf(d, check);
  const read = pagesRead(d, check);
  const refused = d.page_results.filter((p) => p.check_id === check.id).length - read.length;
  const pages = read
    .map((p) => ({ p, path: shortUrl(p.url, host) }))
    .sort(
      (a, b) =>
        (a.p.depth ?? Infinity) - (b.p.depth ?? Infinity) ||
        (a.path < b.path ? -1 : a.path > b.path ? 1 : 0),
    )
    .map(({ p, path }) => ({ url: p.url, path, status: p.status_code }));
  return {
    pages: shortList(pages),
    line: [
      `We read ${count(read.length)} of the ${pagesWord(check.coverage!.pages_discovered)} we found.`,
      refused
        ? `${count(refused)} more answered HTTP 429 and ${plural(refused, 'was', 'were')} not read.`
        : null,
    ]
      .filter(Boolean)
      .join(' '),
    findings: findings
      ? 'The findings on this screen come from these pages alone.'
      : 'No finding came from these pages.',
  };
}

/** The meta line's count: "6 of 2,473 pages read". */
export const readLine = (check: Check, read: number): string =>
  `${count(read)} of ${pagesWord(check.coverage!.pages_discovered)} read`;

/** Both grades, withheld for the one reason (point b): no letter, score, estimate or basis. */
export function refusedGrades(): [GradeView, GradeView] {
  const none = (label: string): GradeView => ({
    label,
    letter: null,
    score: null,
    tone: 'default',
    withheld: true,
    summary: REFUSED_NO_GRADE,
    basis: null,
  });
  return [none('Technical SEO'), none(AI_READABILITY_LABEL)];
}

/** What a crawler was tested on and what came of it, with the state its glyph draws (rule 7). */
export interface TestedView {
  words: string;
  state: PillState;
}

/** What a page answered a crawler that was not let in, after "6 pages tested, ". */
const OUTCOME: Partial<Record<CrawlerResult['verdict'], string>> = {
  blocked_by_ua_rule: 'blocked',
  challenged_ua: 'challenged',
  refused_unverified: 'refused to unverified addresses',
  rate_limited: 'rate limited',
  payment_required: 'asked to pay',
  redirected_away: 'sent to another host',
};

/**
 * One crawler's row: what was tested, never a verdict on the site. "6 pages tested, allowed on those",
 * from the crawler's own counts (`pages_measured`, `pages_served`). A crawler known from robots.txt
 * alone says what robots.txt says, and one that was not tested says that. The check keeps one outcome
 * for each crawler, not a count of each, so an outcome its templates do not all share is "mostly".
 */
export function testedOf(c: CrawlerResult): TestedView {
  if (c.verdict === 'disallowed_by_robots') {
    return { words: 'robots.txt disallows it', state: 'bad' };
  }
  if (c.verdict === 'edge_blocks_automation') {
    return { words: `not tested: the site’s edge ${EDGE_PILL}`, state: 'unverified' };
  }
  if (c.verdict === 'not_measured') return { words: 'not tested', state: 'unverified' };
  if (c.evidence_class === 'declared') return { words: 'robots.txt allows it', state: 'neutral' };
  const n = c.pages_measured;
  const served = c.pages_served;
  const tested = `${pagesWord(n)} tested`;
  const those = n === 1 ? 'it' : 'those';
  if (isAllowed(c.verdict)) {
    return {
      words:
        served === undefined || served >= n
          ? `${tested}, allowed on ${those}`
          : `${tested}, allowed on ${count(served)} of ${those}`,
      state: 'ok',
    };
  }
  const outcome = OUTCOME[c.verdict]!;
  const state = isBlocked(c.verdict) ? 'bad' : 'warn';
  if (served) {
    return {
      words: `${tested}, allowed on ${count(served)} of ${those}, mostly ${outcome} on the rest`,
      state,
    };
  }
  const alike = c.by_template.every((t) => t.verdict === c.verdict);
  return { words: `${tested}, ${alike ? '' : 'mostly '}${outcome} on ${those}`, state };
}

/**
 * The pages the crawler tests reached. `sampledCoverage` counts the pages the sample planned, which a
 * refused audit may never have tested (its crawler tests do not run after the stop).
 */
export function testedCoverage(d: ViewDataset, check: Check): CoverageView {
  const c = check.coverage!;
  const rows = d.page_results.filter(
    (p) => p.check_id === check.id && p.sampled && p.crawlers_reached !== null,
  );
  // Finished crawler tests tested every sampled page; the record may keep fewer rows (jobLinesOf).
  const tested = jobsOf(d, check).crawler_tests ? c.pages_sampled : rows.length;
  const groups =
    rows.length === tested
      ? new Set(rows.map((p) => p.template_key)).size
      : Math.max(1, Math.min(c.templates.length, tested));
  return { tested, total: c.pages_discovered, groups };
}

/**
 * The decision block: the finding the pages read lead with, no confidence, how many pages were read
 * (`read`, the headline's count) and what each crawler was tested on.
 */
export function refusedDecision(
  check: Check,
  first: ResultView['first'],
  coverage: CoverageView,
  read: number,
): DecisionView {
  return {
    verdict:
      first.kind === 'fix'
        ? `The most important finding on the pages read: ${first.title}`
        : first.title,
    confidence: null,
    coverage,
    read: `Read ${count(read)} of ${pagesWord(check.coverage!.pages_discovered)}`,
    smallSample: smallSampleWords(coverage),
    access: check.crawlers.filter(isAi).map((c) => {
      const { words, state } = testedOf(c);
      return { ua: c.ua, word: words, pill: state };
    }),
  };
}

/** The first card when the pages read gave no finding: what was read, and that it says no more. */
export function refusedNoFixCard(
  check: Check,
  read: number,
  tested: number,
  kept: boolean,
): Exclude<ResultView['first'], { kind: 'fix' }> {
  const found = check.coverage!.pages_discovered;
  return {
    kind: 'unmeasured',
    label: 'No finding on the pages read',
    title: 'Too little was read to say how the site does',
    body: [
      `No finding came from the ${pagesWord(read)} read.`,
      found > read ? `The other ${count(found - read)} found were not read.` : null,
      tested ? null : 'No page was tested as the AI crawlers.',
    ]
      .filter(Boolean)
      .join(' '),
    action: kept ? null : { label: 'Watch this site', href: '#keep' },
  };
}

/** The doors of the overview by what each covers, as `resultView` built them for any check. */
export interface CheckedDoors {
  access: DoorView;
  withoutJs: DoorView;
  structure: DoorView;
  links: DoorView;
  content: DoorView;
  signals: DoorView;
  changes: DoorView;
}

/** Every crawler's words, those that share them said together: "GPTBot and ClaudeBot: 6 pages…". */
function accessBody(check: Check): string {
  const by = new Map<string, string[]>();
  for (const c of check.crawlers) {
    const { words } = testedOf(c);
    by.set(words, [...(by.get(words) ?? []), c.ua]);
  }
  return [...by].map(([words, uas]) => `${listOf(uas)}: ${words}.`).join(' ');
}

/** A content check's pages, passing of read, over every template; null when it read none. */
function passing(check: Check, name: string): { passed: number; of: number } | null {
  const rows = check.content?.checks.find((c) => c.check === name)?.by_template ?? [];
  const of = rows.reduce((n, r) => n + r.total, 0);
  return of ? { passed: rows.reduce((n, r) => n + r.passing, 0), of } : null;
}

const CONTENT_WORDS = [
  ['direct_answer_150', 'Title answered in the first paragraph'],
  ['question_headings', 'Headings phrased as questions'],
  ['schema_with_description', 'Schema present'],
] as const;

/** Where a signal is looked for, after "found" or "not found"; the others are each one address. */
const SIGNAL_PLACE: Partial<Record<ScreenSignal, string>> = {
  schema_org: 'on the pages read',
  content_signals: 'in robots.txt',
};

/**
 * The agent-readiness section: what was found where we looked, and which signals were not tested. No
 * count of signals present and no line on which of them count: both would be said of the site. A signal
 * the check could not determine, or did not record, was not tested; with none of those that count
 * towards the grade determined, the pill says that.
 */
function signalsDoor(check: Check, door: DoorView, read: number): DoorView {
  const known = screenSignals(check).filter((s) => s.state !== 'indeterminate');
  const untested = SCREEN_SIGNALS.filter((k) => !known.some((s) => s.signal === k));
  return {
    ...door,
    pill: {
      state: 'neutral',
      label: known.some((s) => s.counts_toward_grade) ? `${pagesWord(read)} read` : 'not tested',
    },
    body: [
      ...known.map(
        (s) =>
          `${SIGNAL_NAMES[s.signal]}: ${s.state === 'detected' ? 'found' : 'not found'} ${SIGNAL_PLACE[s.signal] ?? 'at its address'}.`,
      ),
      untested.length ? `Not tested: ${listOf(untested.map((k) => SIGNAL_NAMES[k]))}.` : null,
    ]
      .filter(Boolean)
      .join(' '),
    footer: 'Checked by fetch',
    coverage: {
      read: known.length
        ? `Looked for ${known.length} of ${SCREEN_SIGNALS.length} signals, only in what was read`
        : 'No signal was tested',
    },
  };
}

/**
 * "Everything we checked", each section said of the pages read or tested alone (point d). A section
 * that measured nothing, and the changes one, keep the words they have for any check. `fixWords` is a
 * section's count of fixes.
 */
export function refusedDoors(
  d: ViewDataset,
  check: Check,
  doors: CheckedDoors,
  tested: CoverageView,
  measured: CoverageView,
  fixWords: (section: 'crawler_access' | 'without_js' | 'structure') => string,
): DoorView[] {
  const read = pagesRead(d, check);
  const ai = check.crawlers.filter(isAi).length;
  const search = check.crawlers.length - ai;
  const plain = ({ bar: _, ...door }: DoorView): DoorView => door;
  const unmeasured = (door: DoorView) => door.pill.label === 'not measured';

  const access: DoorView = {
    ...plain(doors.access),
    pill: {
      state: 'neutral',
      label: tested.tested ? `${pagesWord(tested.tested)} tested` : 'not tested',
    },
    body: accessBody(check),
    footer: `${ai} AI crawlers, ${search} search engines by robots.txt · ${fixWords('crawler_access')}`,
    coverage: tested.tested ? { pages: tested } : { read: 'No page was tested as a crawler' },
  };

  const share = check.without_js?.site_text_share;
  const withoutJs: DoorView =
    share === undefined
      ? doors.withoutJs
      : {
          ...plain(doors.withoutJs),
          pill: { state: 'neutral', label: `${percent(share)}% on ${pagesWord(measured.tested)}` },
          body: `On the ${pagesWord(measured.tested)} measured, ${percent(share)}% of the text is in the HTML before JavaScript runs.`,
          footer: capitalise(fixWords('without_js')),
        };

  const structure: DoorView = unmeasured(doors.structure)
    ? doors.structure
    : {
        ...plain(doors.structure),
        pill: { state: 'neutral', label: 'not graded' },
        body: `The pages read hold ${count(check.structure!.internal_links)} internal ${plural(check.structure!.internal_links, 'link', 'links')}. The rest of the site was not read, so its structure is not described.`,
        footer: capitalise(fixWords('structure')),
        coverage: { read: `Read ${pagesWord(read.length)}` },
      };

  const content: DoorView = check.content
    ? {
        ...plain(doors.content),
        pill: { state: 'neutral', label: 'not scored' },
        body: CONTENT_WORDS.flatMap(([name, words]) => {
          const p = passing(check, name);
          return p ? [`${words}: ${count(p.passed)} of ${pagesWord(p.of)} checked.`] : [];
        }).join(' '),
      }
    : doors.content;

  return [
    access,
    withoutJs,
    structure,
    {
      ...doors.links,
      // A pill that says a site has none of a problem says it here of too few pages: how many instead.
      pill: doors.links.pill.label.startsWith('no ')
        ? { state: 'neutral', label: `${pagesWord(read.length)} read` }
        : doors.links.pill,
      coverage: { read: `Read ${pagesWord(read.length)}` },
    },
    content,
    signalsDoor(check, plain(doors.signals), read.length),
    doors.changes,
  ];
}
