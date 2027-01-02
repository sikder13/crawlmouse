/**
 * The Result (overview) screen as data, built from one check of a contract fixture: the numbers
 * and sentences about the site. The headings, the Pro pitch and the keep bar are the component's.
 * The values view/inventory.ts lists are checked against the fixture by
 * __tests__/v2/perturbation.test.tsx.
 */
import { AI_READABILITY_LABEL, ANONYMOUS_VISIBLE_MS } from './result-constants';
import { openFix, type OpenFixView } from './segment/fixes';
import { endedJobSentence, jobLinesOf, jobsOf, unfinishedJobs } from './jobs';
import { CHANGES_LOG_COPY } from '../copy/changes-log';
import {
  instant,
  type Change,
  type Check,
  type CrawlerResult,
  type Fix,
  type FixSection,
  type PageResult,
} from '@crawlmouse/types/v2';
import { findCheck, fixesShownAt, siteOf } from '../dataset-lookups';
import {
  AI_WAITING,
  aiUnmeasured,
  effectHeadline,
  formatPoints,
  scoreMoveText,
  groupSum,
  NO_EFFECT,
  NO_EFFECT_SHORT,
  pagesReadable,
} from './effect-headline';
import { groupByType, groupTitle, placeRanges } from './fix-groups';
import { titleAmong } from './fix-title';
import { openFixes, type FixPlan } from './free-fixes';
import { checkShown } from './checks';
import { listedChanges, withoutWithheldSeo } from './listed-changes';
import { noFixKind, noPageServed, servedWord } from './no-fix-card';
import {
  anySectionMeasured,
  everySectionMeasured,
  noFixWords,
  sectionMeasured,
} from './section-measured';
import { CRAWL_USER_AGENT } from '../help/pinned';
import { ACCOUNT_ACTIONS, ACCOUNT_NAV } from './account-actions';
import { SCREEN_SIGNALS, SIGNAL_NAMES, screenSignals, type ScreenSignal } from './screen-signals';
import {
  dateTimeUtc,
  dateTimeZoned,
  dayTimeZoned,
  listOf,
  listSome,
  percent,
  templateNoun,
} from '../format';
import { toneOf, wholeScore } from '../letters';
import type { LayoutNode, Point } from '../map-layout';
import type { SegmentKey } from './segment/frame';
import { linksFacts } from './segment/links-facts';
import { countingWords } from './segment/signal-count';
import { aiEstimate, aiEstimateSentence, aiWithheldLine } from './ai-estimate';
import { hasTextShare, NO_TEXT_SHARE, textWithoutJsLine } from './text-share';
import {
  EDGE_PILL,
  EDGE_SENTENCE,
  aiLetterBasis,
  aiSummary,
  NOT_YET_IN_THE_SCORE,
  partsNotInScore,
  isAi,
  isAllowed,
  isBlocked,
  isChallenged,
  keptOutClauses,
  meetsEdge,
  isRefused,
  refusalSentence,
  seoSummary,
  clientRenderedTemplates,
  crawledAll,
  verbFor,
  withoutJsTemplates,
  withoutJsTitle,
} from '../sentences';
import { capitalise, count, numberWord, plural } from '../words';
import type { ViewDataset } from '../dataset-lookups';
import { PROOF_LINK, proofHref, standingProof } from './fix-proof-link';
import {
  compareFixes,
  NOTHING_MATERIAL,
  triageFixes,
  type ReviewReason,
  type Triage,
  type TriagedFix,
} from './fix-triage';
import { decisionOf, evidenceOf, type DecisionView, type EvidenceView } from './decision';
import {
  pagesRead,
  pagesReadView,
  readLine,
  refusedDecision,
  refusedDoors,
  refusedGrades,
  refusedNoFixCard,
  testedCoverage,
  testedOf,
  type PagesReadView,
  type TestedView,
} from './refused';

const NOT_COMPARED = CHANGES_LOG_COPY.notCompared;

export interface GradeView {
  label: string;
  letter: string | null;
  score: number | null;
  tone: 'default' | 'bad';
  withheld: boolean;
  summary: string;
  /**
   * What the letter is from, when its total is not from every part (`aiLetterBasis`, from the grade's
   * `total_from`); null otherwise, and for Technical SEO.
   */
  basis: string | null;
  /**
   * The letter is an estimate between two others (`aiEstimate`), which the screens tag; absent for a
   * grade the check gave, or one its lowest and highest totals agree on.
   */
  estimated?: true;
  /** An estimate's lowest and highest letters, and the line that names them, which is its `summary`. */
  low?: string;
  high?: string;
  note?: string;
}

export interface CoverageView {
  tested: number;
  total: number;
  groups: number;
}

/**
 * The pages tested as the crawlers, and the template groups they were drawn from. When the record
 * holds each sampled page, the groups are counted from those pages; a record that holds fewer (a
 * contract fixture) cannot say, and the count is then the check's templates, capped by the pages
 * tested, since a page belongs to one template.
 */
export function sampledCoverage(d: ViewDataset, check: Check): CoverageView {
  const coverage = check.coverage!;
  const sampled = d.page_results.filter((p) => p.check_id === check.id && p.sampled);
  return {
    tested: coverage.pages_sampled,
    total: coverage.pages_discovered,
    groups:
      sampled.length === coverage.pages_sampled
        ? new Set(sampled.map((p) => p.template_key)).size
        : Math.min(coverage.templates.length, coverage.pages_sampled),
  };
}

/**
 * The pages measured for text without JavaScript, and the groups they were drawn from (CTO notes
 * 109, 110). A check at the Readable-point grade version records them in `without_js.readable`:
 * the render step's own sample, or every graded page after a full render, of the graded pages,
 * across the Readable groups. That is not the sample tested as the crawlers (`coverage.pages_sampled`).
 * A check that records none measured the crawler sample, so it reads as `sampledCoverage`.
 */
export function measuredCoverage(d: ViewDataset, check: Check): CoverageView {
  const r = check.without_js?.readable;
  if (!r) return sampledCoverage(d, check);
  return { tested: r.measured_pages, total: r.graded_pages, groups: r.groups_measured };
}

/** A door's pill tone. The same names as the StatusPill states, so the screen passes it straight on. */
export type PillState = 'ok' | 'warn' | 'bad' | 'unverified' | 'neutral';

export interface DoorView {
  title: string;
  /**
   * "What changed" at a re-check: each fix resolved there that stands verified, linked to its
   * "Fixed, and proven" card (note 012). The door is then drawn without a link of its own.
   */
  proofs?: { title: string; label: string; href: string }[];
  pill: { state: PillState; label: string };
  /** The pill's figure as a share of 100, in the pill's tone (result.test.ts checks both). */
  bar?: { percent: number; tone: 'bad' | 'warn' | 'neutral' };
  body: string;
  footer: string;
  /**
   * What the door's figures rest on: the pages tested, drawn as the coverage line, or, for a door
   * that reads no pages, a line saying what it read instead.
   */
  coverage: { pages: CoverageView } | { read: string };
  href: string;
  keep?: boolean;
  /** A door the locked Result screen does not have (frame.ts ADDED_SEGMENTS). */
  added?: boolean;
}

export interface FixRowView {
  /** The id of the row's first fix, or `rest` for the last grouped row. */
  key: string;
  /**
   * The row's place in the list, by fix: "4", or "4–9" for a row that stands for the fixes at those
   * places. A row whose fixes are not next to each other gives each run of them: "1–4, 171–172".
   */
  place: string;
  title: string;
  scope: string | null;
  points: string;
  /** The fix's effort as stored (`effortWords`); null for a grouped row or a fix with none. */
  effort: string | null;
  open: boolean;
  /** How many fixes the row stands for: more than 1 for the findings of one type (fix-groups.ts). */
  count: number;
  /** How many of the fixes the row stands for are experimental: the row labels them. */
  experimental: number;
  href: string;
}

/** The first fix card's extras when it is the edge fix to confirm and fix. */
export interface ConfirmView {
  label: string;
  badge: string;
  /** Re-checks after the change: a kept site re-runs from Sites, an unkept one is a new audit. */
  recheck: { label: string; href: string };
  /** The keep bar under the card on an audit nobody has kept; null once kept. */
  keep: { body: string; label: string; href: string } | null;
}

export interface CrawlerRowView {
  ua: string;
  group: string;
  verdict: CrawlerResult['verdict'];
  evidence: CrawlerResult['evidence_class'];
  status: string;
  text: string;
  /** S-610: on an audit the site refused, what was tested, which the row says in place of a verdict. */
  tested?: TestedView;
}

export interface ResultView {
  state: 'result';
  /** `estimated`: the check withheld its AI readability letter and the view shows an estimate. */
  variant: 'issues' | 'clean' | 'withheld' | 'estimated';
  domain: string;
  crawledLine: string;
  /**
   * A partial check's jobs, one sentence each (owner rule R2): "Crawl: done, 96 of 140 pages",
   * "Crawler tests: not finished, 12 of 40 pages tested"; a crawl that met its page cap names the cap
   * (`endedJobSentence`). Null for a finished check, whose crawled line already says every page was
   * read.
   */
  jobs: string[] | null;
  /**
   * S-610: why the audit ended, when six 429s in a row ended its crawl: "The site refused the crawl
   * after 6 pages." (`refusalSentence`). It is the screen's headline, over what the site's owner can do
   * and a retry button. Null for any other check.
   */
  refusal: string | null;
  /** S-610: the pages a refused audit read, and whether they gave a finding. Null for any other check. */
  read: PagesReadView | null;
  /**
   * The crawl read one page and its HTML holds no text before JavaScript runs (issue #594, A7): the
   * headline says so and the decision's verdict gives the page's words. False for any other check.
   */
  emptyPage: boolean;
  crawledAt: string;
  /** When an unkept result expires, as a timestamp; null once kept. */
  keptUntil: string | null;
  grades: [GradeView, GradeView];
  /**
   * S-12: the first screen's answer, before anything else: the verdict with its confidence, the
   * coverage line, a tiny sample in plain words, and the AI crawlers' access (decision.ts).
   */
  decision: DecisionView;
  /**
   * The third card: the one fix to make today; with no fix, what that rests on (`noFixKind`): a clean
   * bill, a check that did not measure everything, or a site that served no page.
   */
  /**
   * Whether the competitor prompt may show: only when at least one AI crawler was measured,
   * since it sells comparing a measurement.
   */
  competitorPrompt: boolean;
  first:
    | {
        kind: 'fix';
        /** The title as stored: the verdict names the fix by it, and so does a public report's snapshot. */
        title: string;
        /** The title the card shows: the one its table row shows, told apart from a twin (`titleAmong`). */
        cardTitle: string;
        body: string;
        href: string;
        /**
         * The fix's steps, what to keep and the check run afterwards, as the packet block shows them
         * (`openFix`, segment/fixes.ts); null when the fix has no packet.
         */
        steps: string | null;
        /** The whole packet as plain text for "Copy as a prompt"; null when it has none. */
        prompt: string | null;
        /** S-12: what the check recorded of the finding (`evidenceOf`); null when it holds none. */
        evidence: EvidenceView | null;
        /**
         * The edge fix of a site whose AI readability the edge withheld, shown to confirm and fix
         * (fix-triage.ts `edgeConfirm`); null for every other first fix.
         */
        confirm: ConfirmView | null;
      }
    | {
        /** `review`: findings exist, and none is eligible for Fix now (fix-triage.ts) or moves a grade. */
        kind: 'all-clear' | 'unmeasured' | 'not-served' | 'review';
        label: string;
        title: string;
        body: string;
        /** The way to start watching an audit nobody has kept; null once it is kept. */
        action: { label: string; href: string } | null;
        /** A refused check: the user agent to look for in the logs, and where our crawler is described. */
        logIdentity?: { agent: string; href: string; untaggedControl: boolean };
      };
  doors: DoorView[];
  /**
   * The check's fixes in three groups, by id, each in its group's order (fix-triage.ts). The first
   * card's fix is chosen from `fixNow` (`recommendedFix`); a Needs review row carries why it is held.
   */
  triage: {
    fixNow: string[];
    needsReview: { id: string; reasons: ReviewReason[] }[];
    opportunities: string[];
  };
  fixes: {
    total: number;
    open: number;
    pro: number;
    /** "3 open free · 5 with Pro" on the Free plan; "8 open" on a paid plan or a trial. */
    summary: string;
    rows: FixRowView[];
  } | null;
  crawlers: CrawlerRowView[] | null;
  /**
   * Under the crawler table when no row holds a text share, whose column is then not drawn
   * (`hasTextShare`): the site's own share; null when a row holds one or the site's was not measured.
   */
  textLine: string | null;
  map: {
    /** False when pages answered and none was served: there is no link map to offer. */
    served: boolean;
    pages: number;
    links: number;
    /** Null when no link was read: zero would read as none found. */
    orphans: number | null;
    /** Where the map door opens: the link-map explorer. */
    href: string;
    /** A drawing was stored and it shows a single dot, so the door leaves it out (`drawsMap`). */
    dot?: true;
  } & (
    | { nodes: LayoutNode[]; positions: Record<string, Point> }
    /** No drawing was stored for the check, or one that shows a single dot: no thumbnail. */
    | { nodes: null; positions: null }
  );
}

export type ResultPageView =
  | ResultView
  | { state: 'loading' }
  | { state: 'empty'; domain: string; queuedAt: string }
  | { state: 'error'; domain: string; failedAt: string; reason: string }
  | { state: 'expired'; domain: string; expiredAt: string; crawledAt: string };

const SECTIONS: Record<string, FixSection> = {
  access: 'crawler_access',
  withoutJs: 'without_js',
  structure: 'structure',
  content: 'content',
};

/**
 * `check` with neither grade given, for a crawl the site refused (S-610): what is built from it then
 * names no letter and no score. The stored check keeps its own.
 */
function withoutGrades(check: Check): Check {
  return {
    ...check,
    technical_seo: {
      ...check.technical_seo!,
      grade: null,
      score: null,
      site_structure_score: null,
    },
    ai_readability: {
      ...check.ai_readability!,
      withheld: true,
      withheld_reasons: ['too_few_pages_read'],
      total: null,
      grade: null,
    },
  };
}

function grade(
  check: Check,
  fixes: readonly Fix[],
  isOpen: (f: Fix) => boolean,
  notServed: boolean,
  paid: boolean,
): [GradeView, GradeView] {
  const t = check.technical_seo!;
  const ai = check.ai_readability!;
  const estimate = aiEstimate(check);
  const note = estimate ? aiEstimateSentence(estimate, paid) : '';
  if (isRefused(check)) return refusedGrades();
  return [
    {
      label: 'Technical SEO',
      letter: t.grade,
      score: t.score === null ? null : wholeScore(t.score),
      tone: t.grade ? toneOf(t.grade) : 'default',
      withheld: t.grade === null,
      summary: notServed
        ? 'No page was served, so nothing was graded.'
        : seoSummary(check, fixes, isOpen),
      basis: null,
    },
    estimate
      ? {
          label: AI_READABILITY_LABEL,
          letter: estimate.letter,
          score: wholeScore(estimate.score),
          tone: toneOf(estimate.letter),
          withheld: false,
          summary: note,
          basis: aiLetterBasis(ai),
          ...(estimate.estimated && {
            estimated: true as const,
            low: estimate.low.letter,
            high: estimate.high.letter,
            note,
          }),
        }
      : ai.withheld
        ? {
            label: AI_READABILITY_LABEL,
            letter: null,
            score: null,
            tone: 'default',
            withheld: true,
            summary: aiWithheldLine(check),
            basis: aiLetterBasis(ai),
          }
        : {
            label: AI_READABILITY_LABEL,
            letter: ai.grade,
            score: wholeScore(ai.total),
            tone: toneOf(ai.grade),
            withheld: false,
            summary: aiSummary(check),
            basis: aiLetterBasis(ai),
          },
  ];
}

/**
 * "1 fix open · 7 on Pro", or what no fix means here (`noFixWords`). On an audit the site refused, no
 * fix says nothing of the site: only that the pages read gave none (S-610).
 */
function fixCount(
  check: Check,
  fixes: readonly Fix[],
  section: FixSection,
  isOpen: (f: Fix) => boolean,
) {
  const here = fixes.filter((f) => f.section === section);
  if (!here.length) {
    return isRefused(check) && sectionMeasured(check, section)
      ? 'no finding on the pages read'
      : noFixWords(check, section);
  }
  const open = here.filter(isOpen).length;
  const pro = here.length - open;
  return [
    open ? `${open} ${plural(open, 'fix', 'fixes')} open` : null,
    pro ? `${pro} on Pro` : null,
  ]
    .filter(Boolean)
    .join(' · ');
}

const BAR_TONE_OF_PILL: Record<PillState, NonNullable<DoorView['bar']>['tone']> = {
  ok: 'neutral',
  neutral: 'neutral',
  unverified: 'warn',
  warn: 'warn',
  bad: 'bad',
};

/**
 * The access pill: what kept the AI crawlers out, counted by kind, or the edge that blocks all
 * automation. The Result door and the Crawler access headline both show it.
 */
export function accessPill(check: Check): DoorView['pill'] {
  const ai = check.crawlers.filter(isAi);
  const allowed = ai.filter((c) => isAllowed(c.verdict));
  const blocked = ai.filter((c) => isBlocked(c.verdict)).length;
  const challenged = ai.filter((c) => isChallenged(c.verdict)).length;
  // A crawler that could not be measured is neither let in nor kept out.
  const unmeasured = ai.filter((c) => c.verdict === 'not_measured').length;
  const kept = ai.length - allowed.length - unmeasured;
  return meetsEdge(check)
    ? { state: 'bad', label: EDGE_PILL }
    : kept === 0 && unmeasured === 0
      ? { state: 'ok', label: `${ai.length} of ${ai.length} allowed` }
      : {
          state: blocked ? 'bad' : 'unverified',
          label: [
            blocked ? `${blocked} blocked` : null,
            challenged ? `${challenged} challenged` : null,
            kept - blocked - challenged ? `${kept - blocked - challenged} kept out` : null,
            unmeasured ? `${unmeasured} not measured` : null,
          ]
            .filter(Boolean)
            .join(' · '),
        };
}

function accessDoor(
  check: Check,
  fixes: readonly Fix[],
  isOpen: (f: Fix) => boolean,
  coverage: CoverageView,
): DoorView {
  const ai = check.crawlers.filter(isAi);
  const search = check.crawlers.filter((c) => !isAi(c));
  const allowed = ai.filter((c) => isAllowed(c.verdict));
  const edge = meetsEdge(check);
  const unmeasured = ai.filter((c) => c.verdict === 'not_measured').length;
  const kept = ai.length - allowed.length - unmeasured;
  const pill = accessPill(check);
  const searchLine = search.every((c) => c.verdict === 'allowed')
    ? `${listOf(search.map((c) => c.ua))} ${plural(search.length, 'is', 'are')} allowed by robots.txt.`
    : `${keptOutClauses(search).join('; ')}.`;
  // The edge is said once, not per crawler.
  const out = keptOutClauses(edge ? ai.filter((c) => c.verdict !== 'edge_blocks_automation') : ai);
  const othersIn =
    allowed.length === 0
      ? ''
      : allowed.length === 1
        ? ' The other AI crawler gets in;'
        : ` The other ${numberWord(allowed.length)} AI crawlers get in;`;
  const body = edge
    ? `${EDGE_SENTENCE} from our published IPs, tagged or not, so what the crawlers themselves get could not be measured.${out.length ? ` ${capitalise(out.join('; '))}.` : ''}`
    : out.length === 0
      ? `All ${numberWord(ai.length)} AI crawlers get in. ${searchLine}`
      : `${capitalise(out.join('; '))}.${othersIn} ${searchLine}`;
  return {
    title: 'Crawler access',
    pill,
    // The bar draws the pill's count, as the other doors' bars draw theirs: the crawlers kept out
    // or not measured, or, with none, the crawlers allowed.
    bar: {
      percent: Math.round(((kept + unmeasured || ai.length) / ai.length) * 100),
      tone: BAR_TONE_OF_PILL[pill.state],
    },
    body,
    footer: `${ai.length} AI crawlers (${ai.filter((c) => c.scored).length} scored), ${search.length} search engines by robots.txt · ${fixCount(check, fixes, SECTIONS.access!, isOpen)}`,
    coverage: { pages: coverage },
    href: '#',
  };
}

function withoutJsDoor(
  check: Check,
  fixes: readonly Fix[],
  isOpen: (f: Fix) => boolean,
  coverage: CoverageView,
  measured: readonly PageResult[],
  paid: boolean,
): DoorView {
  // FACTS K9: the free result measures a sample; Pro measures every page. A sample that was
  // every page leaves Pro nothing more to offer here.
  // On a section that was not measured there is no measurement for Pro to extend.
  const footer =
    // A reader on a paid plan has every page already, and is offered nothing (note 138).
    !paid && check.without_js && coverage.tested < coverage.total
      ? `Every page measured with Pro · ${fixCount(check, fixes, SECTIONS.withoutJs!, isOpen)}`
      : fixCount(check, fixes, SECTIONS.withoutJs!, isOpen);
  // The check holds no site-wide share. Why is not in the check, so the door does not say why.
  if (!check.without_js) {
    return {
      title: 'Readable without JavaScript',
      pill: { state: 'neutral', label: 'not measured' },
      body: 'How much of the text is in the HTML before JavaScript runs was not measured in this audit.',
      footer,
      coverage: { read: 'No site-wide share was recorded for this measurement.' },
      href: '#',
    };
  }
  const share = check.without_js.site_text_share;
  const templates = check.coverage!.templates;
  // The segment's headline rule (CTO note 062): the crawlers' verdicts, or the measured pages.
  const { known, thin, everyShips } = withoutJsTemplates(check, measured);
  const label = (key: string) => templates.find((t) => t.template_key === key)!.label;
  const fine = templates
    .filter((t) => !thin.includes(t.template_key))
    .map((t) => templateNoun(t.label).inList);
  const fineLine = fine.length
    ? ` ${capitalise(listSome(fine))} ${fine.length === 1 ? 'is' : 'are'} fine.`
    : '';
  let body: string;
  // No AI crawler read a template (the edge, or every one kept out): only the browser measured it.
  if (known === null && !thin.length) {
    body = `Measured with a rendering browser: ${percent(share)}% of the text is in the HTML before JavaScript runs.`;
  } else if (thin.length && thin.every((k) => known?.includes(k))) {
    const thinPages = templates
      .filter((t) => thin.includes(t.template_key))
      .reduce((n, t) => n + t.pages, 0);
    body = `The ${listOf(thin.map((k) => templateNoun(label(k)).adjective))} ${plural(thin.length, 'template renders', 'templates render')} client-side, so ${count(thinPages)} pages are near-empty to any bot that doesn't run scripts.${fineLine}`;
  } else if (everyShips) {
    body = `Every template ships its text: ${percent(share)}% of what a browser shows is there without JavaScript.`;
  } else {
    // A template thin by its measured pages alone, or a share under the line with none to name.
    body = `${withoutJsTitle(check, measured)}${thin.length ? fineLine : ''}`;
  }
  return {
    title: 'Readable without JavaScript',
    pill: { state: share >= 0.9 ? 'ok' : 'warn', label: `${percent(share)}% of text` },
    bar: { percent: percent(share), tone: share >= 0.9 ? 'neutral' : 'warn' },
    body,
    footer,
    coverage: { pages: coverage },
    href: '#',
  };
}

function structureDoor(
  check: Check,
  fixes: readonly Fix[],
  isOpen: (f: Fix) => boolean,
  notServed: boolean,
): DoorView {
  if (notServed || !sectionMeasured(check, 'structure')) {
    const why = notServed ? 'No page was served' : 'No internal link was read';
    return {
      title: 'Site structure',
      pill: { state: 'neutral', label: 'not measured' },
      body: `${why}, so the structure of the site was not measured.`,
      footer: capitalise(fixCount(check, fixes, SECTIONS.structure!, isOpen)),
      coverage: { read: `${why}.` },
      href: '#',
    };
  }
  const s = check.structure!;
  const raw = check.technical_seo!.site_structure_score;
  const score = raw === null ? null : Math.round(raw);
  const problems = [
    s.orphan_pages
      ? `${numberWord(s.orphan_pages)} orphan ${plural(s.orphan_pages, 'page', 'pages')}`
      : null,
    s.pages_deeper_than_3
      ? `${numberWord(s.pages_deeper_than_3)} ${plural(s.pages_deeper_than_3, 'page', 'pages')} deeper than three clicks`
      : null,
    s.generic_anchor_share >= 0.25 ? 'anchor text that repeats' : null,
  ].filter(Boolean) as string[];
  const lead = problems.length
    ? `${capitalise(problems.join(', '))}.`
    : crawledAll(check)
      ? 'No orphan pages, every page within three clicks, varied anchor text.'
      : 'Of the pages crawled: no orphans, every one within three clicks, varied anchor text.';
  const hubs = `${capitalise(numberWord(s.hubs))} ${plural(s.hubs, 'hub carries', 'hubs carry')} ${percent(s.hub_pagerank_share)}% of the site's PageRank.`;
  const crawled = check.coverage!.pages_crawled;
  return {
    title: 'Site structure',
    pill: { state: 'neutral', label: score === null ? 'not graded' : `${score} / 100` },
    ...(score === null ? {} : { bar: { percent: score, tone: 'neutral' as const } }),
    body: `${lead} ${hubs}`,
    footer: `Link map, ${count(crawled)} nodes · ${fixCount(check, fixes, SECTIONS.structure!, isOpen)}`,
    coverage: {
      pages: {
        tested: crawled,
        total: check.coverage!.pages_discovered,
        groups: check.coverage!.templates.length,
      },
    },
    href: '#',
  };
}

/**
 * Broken links and page basics: the pages that answer an error, the redirects, and the titles and
 * meta descriptions that are missing or shared, as segment/links-facts.ts reads them from the record.
 */
function linksDoor(d: ViewDataset, check: Check, linksUncounted: boolean): DoorView {
  const f = linksFacts(d, check, { uncounted: linksUncounted });
  return {
    title: 'Broken links and page basics',
    pill: f.pill,
    body: f.body,
    footer: 'Titles and descriptions as each page serves them',
    coverage: { read: f.coverage },
    href: '#',
    added: true,
  };
}

type ContentRow = { template_key: string; passing: number; total: number };

/** A content check's rows with pages read, in the coverage's template order. */
function readRows(check: Check, found: { by_template: ContentRow[] } | undefined): ContentRow[] {
  const order = check.coverage!.templates.map((t) => t.template_key);
  return (found?.by_template ?? [])
    .filter((r) => r.total > 0)
    .sort((a, b) => order.indexOf(a.template_key) - order.indexOf(b.template_key));
}

/** A template answers, or has most headings as questions, from this share of its pages. */
const MOST = 0.75;
/** Below this share, it does not; between the two, it does on some pages. */
const SOME = 0.25;

const nounsOf = (check: Check, rows: readonly ContentRow[]) =>
  rows.map(
    (r) =>
      templateNoun(check.coverage!.templates.find((t) => t.template_key === r.template_key)!.label)
        .pages,
  );

/**
 * "The homepage and blog posts answer their titles in the first paragraph; collection pages do on
 * some pages; product pages don't." The first group present carries the whole predicate.
 */
function answerSentence(check: Check, rows: readonly ContentRow[]): string | null {
  if (!rows.length) return null;
  const share = (r: ContentRow) => r.passing / r.total;
  const answer = rows.filter((r) => share(r) >= MOST);
  if (answer.length === check.coverage!.templates.length) {
    return 'Every template answers its title in the first paragraph.';
  }
  const groups: [rows: ContentRow[], whole: [string, string], short: [string, string]][] = [
    [
      answer,
      ['answers its title in the first paragraph', 'answer their titles in the first paragraph'],
      ['answers its title in the first paragraph', 'answer their titles in the first paragraph'],
    ],
    [
      rows.filter((r) => share(r) < MOST && share(r) >= SOME),
      [
        'answers its title in the first paragraph on some pages',
        'answer their titles in the first paragraph on some pages',
      ],
      ['does on some pages', 'do on some pages'],
    ],
    [
      rows.filter((r) => share(r) < SOME),
      [
        "doesn't answer its title in the first paragraph",
        "don't answer their titles in the first paragraph",
      ],
      ["doesn't", "don't"],
    ],
  ];
  const clauses = groups
    .filter(([g]) => g.length)
    .map(([g, whole, short], i) => {
      const names = nounsOf(check, g);
      const [one, many] = i === 0 ? whole : short;
      return `${listSome(names, ['other page group', 'other page groups'])} ${verbFor(names, one, many)}`;
    });
  return `${capitalise(clauses.join('; '))}.`;
}

/** Few, some or most headings phrased as questions, over every page read; null with none read. */
function questionSentence(rows: readonly ContentRow[]): string | null {
  const total = rows.reduce((n, r) => n + r.total, 0);
  if (!total) return null;
  const share = rows.reduce((n, r) => n + r.passing, 0) / total;
  const word = share < SOME ? 'Few' : share < MOST ? 'Some' : 'Most';
  return `${word} headings are phrased as questions.`;
}

/** Where schema is on every page read, where on some, and where on none. */
function schemaSentence(check: Check, rows: readonly ContentRow[]): string | null {
  if (!rows.length) return null;
  const full = rows.filter((r) => r.passing === r.total);
  const part = rows.filter((r) => r.passing > 0 && r.passing < r.total);
  const none = rows.filter((r) => r.passing === 0);
  if (full.length === check.coverage!.templates.length)
    return 'Schema is present on every template.';
  if (!full.length && !part.length) return 'No page we checked has schema.';
  const where = [
    full.length
      ? `on ${listSome(nounsOf(check, full), ['other page group', 'other page groups'])}`
      : null,
    part.length
      ? `partly on ${listSome(nounsOf(check, part), ['other page group', 'other page groups'])}`
      : null,
  ]
    .filter(Boolean)
    .join(', and ');
  return `Schema is present ${where}${none.length ? `; not on ${listSome(nounsOf(check, none), ['other page group', 'other page groups'])}` : ''}.`;
}

function contentDoor(check: Check, fixes: readonly Fix[], isOpen: (f: Fix) => boolean): DoorView {
  // An AI letter whose total is not from Quotable (`total_from`): the content checks are not yet in it.
  const outOfLetter =
    check.ai_readability !== null && partsNotInScore(check.ai_readability).includes('quotable');
  const footer = `Per-page structure score · ${fixCount(check, fixes, SECTIONS.content!, isOpen)}`;
  const content = check.content;
  if (!content) {
    return {
      title: 'Content an answer engine can quote',
      pill: { state: 'neutral', label: 'not measured' },
      body: meetsEdge(check)
        ? `${EDGE_SENTENCE}, so whether the pages open with a quotable answer could not be measured.`
        : 'Whether the pages open with a quotable answer was not measured in this audit.',
      footer,
      coverage: { read: 'No page was read for these checks.' },
      href: '#',
    };
  }
  const templates = check.coverage!.templates;
  const rows = (name: string) =>
    readRows(
      check,
      content.checks.find((c) => c.check === name),
    );
  const body = [
    answerSentence(check, rows('direct_answer_150')),
    questionSentence(rows('question_headings')),
    schemaSentence(check, rows('schema_with_description')),
  ];

  // Pages the content checks evaluated: for each template, the largest total any check reports.
  const perTemplate = templates.map((t) =>
    Math.max(
      0,
      ...content.checks.map(
        (c) => c.by_template.find((r) => r.template_key === t.template_key)?.total ?? 0,
      ),
    ),
  );
  return {
    title: 'Content an answer engine can quote',
    // no score until a content check counts (score_withheld says why): no bar, as for structure
    ...(content.score === null
      ? {
          pill: {
            state: 'neutral' as const,
            label: outOfLetter ? NOT_YET_IN_THE_SCORE : 'not scored yet',
          },
        }
      : {
          pill: {
            state: content.score >= 80 ? ('ok' as const) : ('warn' as const),
            label: `${wholeScore(content.score)} / 100`,
          },
          bar: {
            percent: wholeScore(content.score),
            tone: content.score >= 80 ? ('neutral' as const) : ('warn' as const),
          },
        }),
    body: body.filter(Boolean).join(' '),
    footer:
      outOfLetter && content.score !== null
        ? `${footer} · Not yet in the AI readability score`
        : footer,
    coverage: {
      pages: {
        tested: perTemplate.reduce((n, p) => n + p, 0),
        total: check.coverage!.pages_discovered,
        groups: perTemplate.filter((p) => p > 0).length,
      },
    },
    href: '#',
  };
}

function signalsDoor(check: Check, notServed: boolean): DoorView {
  const kinds = SCREEN_SIGNALS;
  const shown = screenSignals(check);
  const by = (state: string) => shown.filter((s) => s.state === state);
  const present = by('detected');
  const absent = by('not_detected');
  const unknown = by('indeterminate');
  // The pill counts what is known present. A signal the check could not determine, or did not
  // record, is not tested, and the coverage line says how many were.
  const tested = present.length + absent.length;
  const counted = countingWords(check);
  // On a check that read no page, "0 of 7 present" would read as seven signals looked for and missing.
  const label = notServed
    ? tested === 0
      ? 'Not tested'
      : `${present.length} found, ${tested} of ${kinds.length} tested`
    : // The Signals tab's own sentence (d1/092), so the overview and the tab say the same thing.
      counted.title.replace(/\.$/, '');
  const names = (xs: { signal: ScreenSignal }[]) => xs.map((s) => SIGNAL_NAMES[s.signal]);
  const counting = shown.filter((s) => s.counts_toward_grade);
  // What could not be tested is said in the check's own words, grouped where the words agree.
  const untested = new Map<string, string[]>();
  for (const s of unknown) {
    const evidence = s.evidence.replace(/\.$/, '');
    untested.set(evidence, [...(untested.get(evidence) ?? []), SIGNAL_NAMES[s.signal]]);
  }
  const body = [
    present.length
      ? `${listOf(names(present))} ${present.length === 1 ? 'is' : 'are'} there.`
      : null,
    absent.length
      ? `${capitalise(
          names(absent)
            .map((n) => `no ${n}`)
            .join(', '),
        )}.`
      : null,
    ...[...untested].map(([evidence, ns]) => `${listOf(ns)}: ${evidence}.`),
    counting.length
      ? `${listOf(names(counting))} count; the other ${numberWord(kinds.length - counting.length)} do not yet.`
      : null,
  ]
    .filter(Boolean)
    .join(' ');
  return {
    title: 'Agent-readiness signals',
    pill: { state: 'neutral', label },
    // The bar draws what the pill states: the signals that count, present, out of those that count.
    bar: {
      percent: Math.round(
        notServed || !counted.count.of
          ? (present.length / kinds.length) * 100
          : (counted.count.present / counted.count.of) * 100,
      ),
      tone: 'neutral',
    },
    body,
    footer:
      notServed || (!present.length && unknown.length)
        ? 'Checked by fetch'
        : 'Checked by fetch · nothing urgent',
    coverage: { read: `Tested ${tested} of ${kinds.length} signals` },
    href: '#',
  };
}

/** A first audit has nothing before it. */
const FIRST_AUDIT = { read: 'No earlier audit of this site to compare with' };

/** How the door counts a change of each kind, in the order it lists them. */
const CHANGE_KINDS: readonly [Change['kind'], string][] = [
  ['opened', 'opened'],
  ['resolved', 'resolved'],
  ['changed', 'changed'],
  ['baseline', 'first recorded'],
];

/** The door of a check that has one before it: its own change rows, counted by kind. */
function recheckDoor(d: ViewDataset, check: Check, zone: string): DoorView {
  const changes = listedChanges(withoutWithheldSeo(d.changes, d.checks)).filter(
    (c) => c.check_id === check.id,
  );
  const counted = CHANGE_KINDS.map(
    ([kind, word]) => [changes.filter((c) => c.kind === kind).length, word] as const,
  ).filter(([n]) => n > 0);
  const previous = d.checks.find((c) => c.id === check.previous_check_id);
  // The diff skips what either check did not measure, so "nothing" needs both to have read each section.
  const comparedBoth = !!previous && everySectionMeasured(check) && everySectionMeasured(previous);
  // Owner rule R3: a change is compared only where the job that measures it finished on both checks.
  const unfinished = unfinishedJobs(jobsOf(d, check));
  const partial = unfinished.length > 0;
  const nothing = unfinished.length === 2;
  const proofs = changes
    .filter((c) => c.kind === 'resolved' && c.fix_id !== null)
    .flatMap((c) => {
      const fix = d.fixes.find((f) => f.id === c.fix_id);
      const proof = fix ? standingProof(d, fix.id) : null;
      return fix && proof ? [{ title: fix.title, label: PROOF_LINK, href: proofHref(proof) }] : [];
    });
  return {
    title: 'What changed since last time',
    ...(proofs.length ? { proofs } : {}),
    pill: {
      state: 'neutral',
      label: changes.length
        ? `${changes.length} ${plural(changes.length, 'change', 'changes')}`
        : partial
          ? NOT_COMPARED.pill(nothing)
          : comparedBoth
            ? 'no changes'
            : 'no measured change',
    },
    body: counted.length
      ? `${capitalise(listOf(counted.map(([n, word]) => `${numberWord(n)} ${word}`)))} since the check before this one.${partial ? ` ${NOT_COMPARED.sentence(unfinished)}` : ''}`
      : partial
        ? NOT_COMPARED.body(unfinished)
        : comparedBoth
          ? 'Nothing changed since the check before this one.'
          : 'No change in what both checks measured.',
    footer: 'Each change with what we found beside it',
    coverage: {
      read: partial
        ? NOT_COMPARED.read(unfinished, nothing)
        : previous?.finished_at
          ? `Compared with the check of ${dateTimeZoned(previous.finished_at, zone)}`
          : 'Compared with the check before it',
    },
    href: '#',
  };
}

function changesDoor(
  d: ViewDataset,
  check: Check,
  kept: boolean,
  cadence: string | null,
  zone: string,
): DoorView {
  if (check.previous_check_id !== null) return recheckDoor(d, check, zone);
  if (kept) {
    return {
      title: 'What changed since last time',
      pill: { state: 'neutral', label: 'first audit' },
      body: 'Each re-check shows its diff here: pages added or lost, crawlers newly blocked, templates that broke.',
      footer: cadence ? `Re-checked ${cadence}` : 'No re-check scheduled',
      coverage: FIRST_AUDIT,
      href: '#',
    };
  }
  return {
    title: 'What changed since last time',
    pill: { state: 'neutral', label: 'first audit' },
    body: 'Keep this audit and we re-run it monthly and show the diff here: pages added or lost, crawlers newly blocked, templates that broke.',
    footer: 'Keeping it takes one email',
    coverage: FIRST_AUDIT,
    href: '#keep',
    keep: true,
  };
}

type NoFixCard = Exclude<ResultView['first'], { kind: 'fix' }>;

/** "403", "403 or 429", "401, 403 or 429". */
const eitherOf = (codes: readonly number[]) => {
  return orList(codes.map(statusName));
};

/** "a", "a or b", "a, b or c". */
const orList = (items: readonly string[]) =>
  items.map((x, i) => (i === 0 ? x : i === items.length - 1 ? ` or ${x}` : `, ${x}`)).join('');

/** A status as the card names it: 429 is said in words, beside the code it belongs to. */
const statusName = (code: number) =>
  code === 429 ? '429 (“too many requests”: the site is limiting requests)' : `${code}`;

/** What each refusal status points to. Built from the codes a check holds, so no other is named. */
const REFUSAL_CAUSES: Readonly<Record<number, string>> = {
  401: 'a login or password requirement',
  403: 'a firewall or bot rule',
  429: 'a rate limit',
  451: 'a legal or regional restriction',
};

const causesOf = (codes: readonly number[]) => {
  return orList([...new Set(codes.map((c) => REFUSAL_CAUSES[c] ?? 'what refused the request'))]);
};

const SITES_ACTION = { label: 'Open Sites', href: ACCOUNT_NAV[0].href };
const NEW_AUDIT_ACTION = { label: 'Run a new audit', href: '/' };

/** The third card when pages answered and none with a 200: what they answered, and what to do. */
function notServedCard(check: Check, statuses: readonly number[], kept: boolean): NoFixCard {
  const codes = [...new Set(statuses)].sort((a, b) => a - b);
  const refused = servedWord(codes) === 'refused';
  const moved = codes.every((c) => c >= 300 && c < 400);
  const ai = check.crawlers.filter(isAi);
  const crawlers = meetsEdge(check)
    ? 'The site’s edge refused or challenged our browser-identity request from Crawlmouse’s address, so the crawler requests were not sent.'
    : ai.every((c) => c.verdict === 'not_measured')
      ? `None of the ${numberWord(ai.length)} AI crawlers could be measured.`
      : null;
  const next = refused
    ? `If this was not intended, look for ${causesOf(codes)}, then ${kept ? 'run it again from Sites' : 'run a new audit'}.`
    : moved
      ? 'If the site has moved, run this audit on its new address.'
      : 'Once the site serves its pages, run this audit again.';
  const n = statuses.length;
  return {
    kind: 'not-served',
    label: 'Nothing to grade',
    title: refused ? 'Your site refused our requests' : 'Your site did not serve a page',
    body: [
      `${count(n)} ${plural(n, 'page answered our request', 'pages answered our requests')}, with ${eitherOf(codes)}.`,
      crawlers,
      next,
    ]
      .filter(Boolean)
      .join(' '),
    // An audit page has no re-run route: a kept site re-runs from Sites, an unkept one is a new audit.
    action: refused ? (kept ? SITES_ACTION : NEW_AUDIT_ACTION) : null,
    // The page requests' user agent, named so the owner can find them in their logs. It is not advice
    // to allow it. The edge's browser-identity request carries no Crawlmouse tag, and the card says so.
    ...(refused
      ? {
          logIdentity: { agent: CRAWL_USER_AGENT, href: '/bot', untaggedControl: meetsEdge(check) },
        }
      : {}),
  };
}

/** The third card's label when findings are listed and none of them is in Fix now. */
const REVIEW_LABEL = 'Needs your review';

/**
 * The third card when not everything was measured and no fix leads: it names what was not. It says
 * "No fix found" only when `findings`, the count the fixes table above it heads, is zero.
 */
function unmeasuredCard(check: Check, kept: boolean, findings: number): NoFixCard {
  const out = check.crawlers.filter(isAi).filter((c) => c.verdict === 'not_measured');
  const parts = [
    out.length
      ? `${listOf(out.map((c) => c.ua))} ${plural(out.length, 'was', 'were')} not measured.`
      : sectionMeasured(check, 'crawler_access')
        ? null
        : 'No AI crawler could be tested.',
    check.without_js ? null : 'Text without JavaScript was not measured.',
    sectionMeasured(check, 'structure') ? null : 'No internal link was read.',
    sectionMeasured(check, 'content') ? null : 'No page’s content was checked.',
  ].filter(Boolean);
  return {
    kind: 'unmeasured',
    label: findings === 0 ? 'No fix found' : REVIEW_LABEL,
    title: 'Not everything was measured',
    body: [
      // With findings held for review, "nothing to fix" would contradict the fixes table below.
      ...(anySectionMeasured(check) && findings === 0
        ? ['We found nothing to fix in what we measured.']
        : []),
      ...parts,
    ].join(' '),
    action: kept ? null : { label: 'Watch this site', href: '#keep' },
  };
}

/** Why a finding is held for review, in plain words, one clause per reason it carries. */
const REVIEW_WORDS: Record<ReviewReason, string> = {
  not_detected: 'the last check did not detect it',
  page_gone: 'its page is gone',
  inconclusive: 'the evidence is inconclusive',
  no_steps: 'no steps are written for it yet',
  no_verify: 'there is no check to confirm it once changed',
  not_retestable: 'a re-check cannot move it in its current status',
  marked_intentional: 'it is marked as intentional',
};

/**
 * The third card when findings exist, none in Fix now is recommended, and one held elsewhere moves a
 * grade. It never says nothing material is wrong (that is the all-clear card's alone): it counts the
 * findings, names the top one that moves a grade (Needs review first, then Opportunities), says in
 * plain words why it is held, and links to it.
 */
function reviewCard(
  triage: Triage,
  siteFixes: readonly Fix[],
  fixHref: (fixId: string) => string,
): NoFixCard {
  const review = triage.needsReview.length;
  const opportunities = triage.opportunities.length;
  const n = review + opportunities;
  const topReview = triage.needsReview.find((t) => movesGrade(t.fix, siteFixes));
  const top = topReview?.fix ?? triage.opportunities.find((t) => movesGrade(t.fix, siteFixes))!.fix;
  const why = topReview
    ? `It is held because ${listOf(topReview.reasons.map((r) => REVIEW_WORDS[r]))}.`
    : 'It is a suggestion rather than a confirmed defect, so check it fits the site before acting.';
  const counts = [
    review
      ? `${capitalise(numberWord(review))} ${plural(review, 'finding is', 'findings are')} held for review.`
      : null,
    opportunities
      ? `${capitalise(numberWord(opportunities))} ${plural(opportunities, 'is an opportunity, not a confirmed defect', 'are opportunities, not confirmed defects')}.`
      : null,
  ].filter(Boolean);
  return {
    kind: 'review',
    label: REVIEW_LABEL,
    title: `No confirmed fix to start with. ${capitalise(numberWord(n))} ${plural(n, 'finding needs', 'findings need')} a look first.`,
    body: [...counts, `Start with “${top.title}”.`, why].join(' '),
    action: { label: `Review: ${top.title}`, href: fixHref(top.id) },
  };
}

/** Whether a fix has an estimated gain on either grade, and is not headed "No measurable effect". */
function movesGrade(f: Fix, siteFixes: readonly Fix[]): boolean {
  const { technical_seo: seo, ai_readability: ai } = f.effect;
  return (
    effectHeadline(f, siteFixes).kind !== 'no_effect' &&
    [seo, ai].some((n) => n !== null && formatPoints(n) !== null)
  );
}

/**
 * The fix the overview recommends, in its verdict and its first card alike: the edge fix to confirm
 * while its AI effect is not measured, else the Fix now fix that moves a grade with the highest
 * consequence (`compareFixes`, which orders by it first). Undefined when none does. The overview's
 * read asks here too, for the one fix whose steps it reads (pipeline/load-fixes.ts).
 */
export function recommendedFix(triage: Triage, siteFixes: readonly Fix[]): TriagedFix | undefined {
  const confirm = triage.fixNow.find(
    (t) =>
      t.confirm &&
      t.fix.effect.ai_readability === null &&
      effectHeadline(t.fix, siteFixes).kind !== 'no_effect',
  );
  return (
    confirm ??
    triage.fixNow
      .filter((t) => movesGrade(t.fix, siteFixes))
      .sort((a, b) => compareFixes(a.fix, b.fix))[0]
  );
}

/** The first card when there are fixes and none moves a grade: it says so and recommends none. */
function noGradeMoveCard(total: number): NoFixCard {
  return {
    kind: 'review',
    label: 'If you fix one thing today',
    title: 'No fix moves a grade.',
    body:
      total === 1
        ? 'This audit found one fix, and it has no estimated gain on either grade.'
        : `This audit found ${numberWord(total)} fixes, and none has an estimated gain on either grade.`,
    action: null,
  };
}

/** The crawlers the edge fix names that are scored AI crawlers of the check, else every one it names. */
function edgeCrawlers(check: Check, f: Fix): string[] {
  const scored = f.crawler_uas.filter((ua) =>
    check.crawlers.some((c) => c.ua === ua && isAi(c) && c.scored),
  );
  return scored.length ? scored : f.crawler_uas;
}

/** The line the confirm card adds to the packet's steps. */
export const EDGE_KEEP_STEP = 'Keep the challenge for unknown automation if you need it.';
/** The same sentence without its final period: the packet's own keep line continues it with "; only the crawlers...". */
const EDGE_KEEP_WITHOUT_PERIOD = EDGE_KEEP_STEP.replace(/\.$/, '');

/**
 * The first card when the edge withheld AI readability and its fix is to be confirmed: what was
 * measured, what was challenged, and that the crawlers themselves are only likely challenged.
 */
function confirmCard(
  check: Check,
  f: Fix,
  open: OpenFixView,
  kept: boolean,
  fixHref: (fixId: string) => string,
): Extract<ResultView['first'], { kind: 'fix' }> {
  const crawlers = edgeCrawlers(check, f);
  const seo = check.technical_seo!;
  const structure =
    seo.grade === null
      ? 'Technical SEO is not graded for this audit.'
      : `We could still measure the site’s structure, so Technical SEO is graded (${seo.grade}, ${wholeScore(seo.score!)}/100).`;
  const body = [
    'Requests from our published IPs hit your edge’s challenge, with or without a crawler user agent.',
    crawlers.length
      ? `So AI crawlers such as ${listOf(crawlers)} are likely challenged too; that is not confirmed for the crawlers themselves.`
      : 'So AI crawlers are likely challenged too; that is not confirmed for the crawlers themselves.',
    structure,
    `AI readability stays withheld: ${AI_WAITING.too_few_crawlers_measured.replace(/^AI readability is graded/, 'it is graded')}.`,
  ].join(' ');
  const steps = open.packet
    ? open.packet.includes(EDGE_KEEP_WITHOUT_PERIOD)
      ? open.packet
      : `${open.packet}\n${EDGE_KEEP_STEP}`
    : EDGE_KEEP_STEP;
  const title =
    "Your firewall is challenging automated visitors, so we couldn't grade AI readability";
  return {
    kind: 'fix',
    title,
    cardTitle: title,
    body,
    href: fixHref(f.id),
    steps,
    prompt: open.prompt,
    evidence: evidenceOf(f),
    confirm: {
      label: 'Start here',
      badge: 'Confirm and fix',
      recheck: {
        label: "I've updated Cloudflare, re-check now",
        href: kept ? SITES_ACTION.href : NEW_AUDIT_ACTION.href,
      },
      keep: kept
        ? null
        : {
            body: "Keep this audit and we'll re-check after your change. Start 14 days of Pro: weekly checks and an alert if a crawler gets blocked again.",
            label: 'Keep this audit, start 14 days of Pro',
            href: '#keep',
          },
    },
  };
}

/**
 * The third card when there is nothing to fix: what the AI crawlers' verdicts and the templates
 * show, what would change it, and how the site is watched.
 */
function allClear(
  check: Check,
  kept: boolean,
  cadence: string | null,
  measured: readonly PageResult[],
): NoFixCard {
  const ai = check.crawlers.filter(isAi);
  const inside = ai.filter((c) => isAllowed(c.verdict));
  const out = keptOutClauses(ai);
  const access = !out.length
    ? `All ${numberWord(ai.length)} AI crawlers get in`
    : inside.length
      ? `${out.join('; ')}; the other ${numberWord(inside.length)} AI crawlers get in`
      : out.join('; ');
  const thin = (clientRenderedTemplates(check) ?? []).map(
    (k) => templateNoun(check.coverage!.templates.find((t) => t.template_key === k)!.label).pages,
  );
  // What the crawlers that got in read; with none in, nothing was read to say it of.
  // "Every template ships its text" by the Without-JS headline's rule (CTO note 062); short of it,
  // the measured share, or nothing when there is none.
  const share = check.without_js?.site_text_share ?? null;
  const text = !inside.length
    ? ''
    : thin.length
      ? `, and ${listOf(thin)} ${verbFor(thin, 'is', 'are')} empty without JavaScript`
      : withoutJsTemplates(check, measured).everyShips
        ? ' and every template ships its text'
        : share === null
          ? ''
          : `, and ${percent(share)}% of the text is in the HTML before JavaScript runs`;
  const watch = !kept
    ? 'kept, this audit is re-run monthly and you hear when one lands.'
    : cadence
      ? `it is re-checked ${cadence}, and you hear when one lands.`
      : 'no re-check is scheduled.';
  return {
    kind: 'all-clear',
    label: 'Nothing to fix today',
    title: `${NOTHING_MATERIAL}.`,
    body: `${capitalise(access)}${text}. What changes that is a deploy, a plugin or a new firewall rule; ${watch}`,
    action: kept ? null : { label: 'Watch this site', href: '#keep' },
  };
}

/**
 * A fix's points as the fixes table gives them, by `effectHeadline`'s rule: "+24 AI", "+4 SEO",
 * "No measurable effect", "SEO not estimated", or why its AI effect waits ("AI not yet estimated",
 * "AI after fix 1").
 */
export function points(
  f: Pick<Fix, 'type' | 'effect' | 'section' | 'affected_pages' | 'last_state'>,
  siteFixes: readonly Fix[],
): string {
  const h = effectHeadline(f, siteFixes);
  if (h.kind === 'ai') return `${h.signed} AI`;
  if (h.kind === 'seo') return `${h.signed} SEO`;
  if (h.kind === 'no_effect') return NO_EFFECT_SHORT;
  if (h.kind === 'pages_readable') return h.text;
  if (h.kind === 'none') return '';
  return h.kind === 'waiting' ? h.short : 'SEO not estimated';
}

/** What changes, from the causes behind the fix's crawlers: "A firewall rule and one bot setting". */
const CHANGE_FOR_CAUSE: Partial<Record<NonNullable<CrawlerResult['cause']>, string>> = {
  cloudflare_1020: 'a firewall rule',
  bot_fight_mode: 'one bot setting',
  robots_txt_disallow: 'one robots.txt rule',
  automation_challenge: 'one edge setting',
  verified_bot_only: 'one edge setting',
};

/** A fix's effort as the engine stored it, in words ("about ten minutes"); null when it has none. */
export function effortWords(f: Pick<Fix, 'effort'>): string | null {
  if (!f.effort) return null;
  return f.effort.kind === 'minutes'
    ? `about ${numberWord(f.effort.minutes)} ${plural(f.effort.minutes, 'minute', 'minutes')}`
    : `${numberWord(f.effort.templates)} ${plural(f.effort.templates, 'template', 'templates')}, ${numberWord(f.effort.deploys)} ${plural(f.effort.deploys, 'deploy', 'deploys')}`;
}

function fixFirstBody(check: Check, f: Fix, siteFixes: readonly Fix[], plan: FixPlan): string {
  const causes = [
    ...new Set(
      f.crawler_uas
        .map((ua) => check.crawlers.find((c) => c.ua === ua)?.cause)
        .map((c) => (c ? CHANGE_FOR_CAUSE[c] : undefined))
        .filter((x): x is string => Boolean(x)),
    ),
  ];
  const effort = effortWords(f);
  const what = [causes.length ? listOf(causes) : null, effort].filter(Boolean).join(', ');
  const ai = check.ai_readability!;
  const seo = check.technical_seo!.score;
  const h = effectHeadline(f, siteFixes);
  const estimate = aiEstimate(check);
  const withheldBy = ai.withheld_reasons[0];
  // A refused audit's AI grade is withheld for the refusal, not for a count of pages (S-610).
  const refused =
    isRefused(check) &&
    (h.kind === 'ai' || (h.kind === 'waiting' && h.sentence === AI_WAITING.too_few_pages_read));
  const effect = refused
    ? 'AI readability is not graded for this audit, so no change to it is estimated.'
    : h.kind === 'ai'
      ? estimate
        ? `AI readability about ${scoreMoveText(estimate.score, h.points)}, estimated.`
        : ai.withheld
          ? `${withheldBy ? AI_WAITING[withheldBy] : 'AI readability is not graded yet'}.`
          : `AI readability ${scoreMoveText(ai.total, h.points)}, estimated.`
      : h.kind === 'waiting'
        ? `${h.sentence}.`
        : h.kind === 'no_effect'
          ? `${NO_EFFECT}.`
          : h.kind === 'pages_readable'
            ? `${h.text}.`
            : h.kind === 'none'
              ? ''
              : seo === null || h.kind === 'seo_not_estimated'
                ? 'Technical SEO is not graded for this audit, so no change to it is estimated.'
                : `Technical SEO ${scoreMoveText(seo, h.points)}, estimated.`;
  // The steps are named only where a packet was written; a fix with none ends at its effect.
  // Only the Free plan is told they are free: a paid plan or a trial opens every fix.
  const open = f.packet
    ? ` The steps and the evidence are open${plan === 'free' ? ', free' : ''}.`
    : '';
  return `${what ? `${capitalise(what)}. ` : ''}${effect}${open}`.trim();
}

/** Whether a title states the number `n` as a whole number, grouped ("1,120") or not. */
function statesCount(title: string, n: number): boolean {
  const numbers = title.match(/\d[\d,]*/g) ?? [];
  return numbers.some((x) => Number(x.replace(/,/g, '')) === n);
}

const experimentalIn = (fixes: readonly Fix[]): number =>
  fixes.filter((f) => f.recommendation_class === 'experimental').length;

/** The note beside the fixes heading. "Free" is said to a reader on the Free plan only. */
function fixesSummary(open: number, pro: number, plan: FixPlan): string {
  if (plan !== 'free') return `${open} open`;
  return `${open} open free${pro ? ` · ${pro} with Pro` : ''}`;
}

/** The places of `fixes` in `listed`, as a row gives them (`FixRowView.place`). */
const placeOf = (fixes: readonly Fix[], listed: ReadonlyMap<string, number>): string =>
  placeRanges(fixes.map((f) => listed.get(f.id)!));

function fixRows(
  fixes: readonly Fix[],
  siteFixes: readonly Fix[],
  isOpen: (f: Fix) => boolean,
  fixHref: (fixId: string) => string,
  /** Where a locked row's "See with Pro" goes: the Pro card of an unkept audit, else the plan page. */
  proHref: string,
  /** The section page that lists the fixes of a grouped open row; its first fix when there is none. */
  structureHref: string | null,
): FixRowView[] {
  const open = fixes.filter(isOpen);
  const locked = fixes.filter((f) => !isOpen(f));
  const listed = new Map([...open, ...locked].map((f, i) => [f.id, i + 1]));
  const row = (f: Fix, isOpen: boolean): FixRowView => ({
    key: f.id,
    place: placeOf([f], listed),
    title: titleAmong(f, fixes),
    // A fix to a whole template says how many pages it affects, unless its title already counts them.
    scope:
      f.template_key && !statesCount(f.title, f.affected_pages)
        ? `${count(f.affected_pages)} ${plural(f.affected_pages, 'page', 'pages')}`
        : null,
    points: points(f, siteFixes),
    effort: effortWords(f),
    open: isOpen,
    count: 1,
    experimental: experimentalIn([f]),
    href: isOpen ? fixHref(f.id) : proHref,
  });
  const groupRow = (
    group: readonly Fix[],
    own: Pick<FixRowView, 'key' | 'title' | 'open' | 'href'>,
  ): FixRowView => ({
    ...own,
    place: placeOf(group, listed),
    scope: null,
    points: restPoints(group),
    effort: null,
    count: group.length,
    experimental: experimentalIn(group),
  });
  /** The row of one entry of `groupByType`: a fix alone, or the findings of one type. */
  const rowOf = (group: readonly Fix[], isOpen: boolean): FixRowView => {
    const first = group[0]!;
    if (group.length === 1) return row(first, isOpen);
    return groupRow(group, {
      key: first.id,
      title: groupTitle(group),
      open: isOpen,
      href: isOpen ? (structureHref ?? fixHref(first.id)) : proHref,
    });
  };
  const lockedGroups = groupByType(locked);
  const rest = lockedGroups.slice(2);
  const rows = [
    ...groupByType(open).map((g) => rowOf(g, true)),
    ...lockedGroups.slice(0, 2).map((g) => rowOf(g, false)),
  ];
  if (rest.length === 1) rows.push(rowOf(rest[0]!, false));
  if (rest.length > 1) {
    const others = new Set(rest.flat());
    const inOrder = locked.filter((f) => others.has(f));
    rows.push(
      groupRow(inOrder, {
        key: 'rest',
        title: `${capitalise(numberWord(inOrder.length))} more, grouped by type`,
        open: false,
        href: proHref,
      }),
    );
  }
  return rows;
}

/**
 * The grouped row's points, in the table's short words. Its own rule, so the row reads as the locked
 * Final-Result does ("+5 SEO"):
 *   1. what the group adds up to: Technical SEO points and AI points, each member taken at 0 when
 *      below it (`groupSum`; a member whose effect is not estimated counts 0, so a known sum shows
 *      beside unknown ones), and the pages the `pages_readable` members make readable; when no
 *      member's Technical SEO effect is estimated and nothing else adds up, "SEO not estimated";
 *   2. with nothing of that, how many members' AI effect still waits, "AI not yet estimated for N";
 *   3. otherwise "SEO not estimated" when a member's Technical SEO effect is not estimated (a fix first
 *      opened in a refused check keeps a null effect until it is found again), else "No measurable
 *      effect", so the row never reads "No measurable effect" beside a member whose Technical SEO
 *      effect is not estimated.
 * A pages-headed fix is never counted as waiting: its pages line is a part of step 1, so step 2 is
 * not reached.
 */
export function restPoints(
  fixes: readonly Pick<Fix, 'type' | 'effect' | 'affected_pages' | 'last_state'>[],
): string {
  const seoKnown = fixes.some((f) => f.effect.technical_seo !== null);
  const seo = seoKnown
    ? formatPoints(groupSum(fixes.map((f) => f.effect.technical_seo ?? 0)))
    : null;
  const ai = formatPoints(groupSum(fixes.map((f) => f.effect.ai_readability ?? 0)));
  const figures = [seo && `${seo} SEO`, ai && `${ai} AI`].filter(Boolean).join(', ');
  const sums = [figures || null, pagesReadable(fixes)].filter(Boolean);
  if (sums.length) return sums.join('; ');
  if (!seoKnown) return 'SEO not estimated';
  // A member whose AI effect waits on an unmeasured part is not counted as waiting (F-274).
  const waiting = fixes.filter((f) => f.effect.ai_readability === null && !aiUnmeasured(f)).length;
  if (waiting) return `AI not yet estimated for ${waiting}`;
  if (fixes.every(aiUnmeasured)) return '';
  return fixes.some((f) => f.effect.technical_seo === null) ? 'SEO not estimated' : NO_EFFECT_SHORT;
}

const GROUP_NAMES: Record<CrawlerResult['group'], string> = {
  search_engine: 'Search engine',
  ai_search: 'AI search',
  ai_training: 'AI training',
};

/** A crawler's group as a row names it: "Search engine", "AI search, scored", "AI training, not scored". */
export const crawlerGroup = (c: Pick<CrawlerResult, 'group' | 'scored'>): string =>
  c.group === 'search_engine'
    ? GROUP_NAMES[c.group]
    : `${GROUP_NAMES[c.group]}, ${c.scored ? 'scored' : 'not scored'}`;

function crawlerRows(check: Check): CrawlerRowView[] {
  return check.crawlers.map((c) => ({
    ua: c.ua,
    group: crawlerGroup(c),
    verdict: c.verdict,
    evidence: c.evidence_class,
    // A null status is a robots.txt reading only when the verdict was declared by robots.txt.
    status:
      c.status !== null
        ? String(c.status)
        : c.verdict === 'not_measured'
          ? 'not measured'
          : c.evidence_class === 'declared'
            ? 'robots.txt'
            : 'no standard status',
    text: c.text_share === null ? NO_TEXT_SHARE : `${percent(c.text_share)}%`,
  }));
}

/**
 * Whether a stored drawing shows more than one dot: two pages at two places. docs.github.com's
 * overview drew a single dot for 500 pages.
 */
export function drawsMap(map: Pick<NonNullable<ResultOptions['map']>, 'nodes' | 'positions'>) {
  const places = new Set(
    map.nodes.map((n) => {
      const at = map.positions[n.id];
      return at ? `${Math.round(at.x)},${Math.round(at.y)}` : 'unplaced';
    }),
  );
  return places.size > 1;
}

/**
 * Answers that say an address has no page: such an address is not a page of the site (F-244). The
 * engine's GONE_STATUSES (packages/engine/src/v2/detectors/thresholds.ts), held equal to it by
 * crawled-line.test.ts; not imported, so this view stays out of the engine's modules.
 */
export const NOT_FOUND_STATUSES: readonly number[] = [404, 410];

/** How many of a check's addresses answered that they have no page. */
const notFoundIn = (statuses: readonly (number | null)[]): number =>
  statuses.filter((s) => s !== null && NOT_FOUND_STATUSES.includes(s)).length;

/**
 * "All 214 pages crawled", or "96 of 140 pages crawled" when the crawl stopped short, counting only
 * pages: an address that answered 404 or 410 is crawled and found, but it is not a page, so it comes
 * off both sides and is named after them ("All 21 pages crawled; 2 addresses answered not found").
 * `coverage.pages_crawled` keeps counting every address fetched, as the engine and the diff use it.
 */
function crawledLine(
  check: Check,
  answeredIfNoneServed: number | null,
  statuses: readonly (number | null)[],
) {
  const { pages_crawled, pages_discovered } = check.coverage!;
  if (answeredIfNoneServed !== null)
    return `${count(answeredIfNoneServed)} ${plural(answeredIfNoneServed, 'page', 'pages')} answered, none served`;
  const notFound = notFoundIn(statuses);
  const crawled = pages_crawled - notFound;
  const found = pages_discovered - notFound;
  const pages =
    crawled === found
      ? `All ${count(found)} ${plural(found, 'page', 'pages')} crawled`
      : `${count(crawled)} of ${count(found)} pages crawled`;
  return notFound === 0
    ? pages
    : `${pages}; ${count(notFound)} ${plural(notFound, 'address', 'addresses')} answered not found or gone`;
}

export interface ResultOptions {
  /**
   * The map's drawing: the layout of this check's crawl, made by the caller. Null when the check
   * has no drawing to show; the map door then carries its counts and no thumbnail.
   */
  map: { nodes: LayoutNode[]; positions: Record<string, Point> } | null;
  /** The reader's plan: Free opens the free fixes (free-fixes.ts), Pro opens every live fix. */
  plan?: FixPlan;
  /**
   * Show a check that has since been kept as it was at its finish, before anyone kept it: the
   * locked Result screen is that moment of the bad-site audit. Its expiry is then the finish plus
   * the anonymous window, since the fixture no longer stores one.
   */
  asFirstSeen?: boolean;
  /** Where each door opens: the segment pages. Omitted, the doors link nowhere yet ("#"). */
  segmentHref?: (key: SegmentKey) => string;
  /** Where an open fix opens: its fix page, by id. Omitted, "#". */
  fixHref?: (fixId: string) => string;
  /** Where the map door opens: the link-map explorer. Omitted, "#". */
  mapHref?: string;
  /**
   * Ids of the fixes marked as intentional: held out of Fix now and listed under Needs review, the
   * fix and its evidence unchanged. Omitted, none.
   */
  intentional?: ReadonlySet<string>;
  /** Ids of the fixes with a packet, where only the recommended fix's was read (load-fixes.ts). */
  packeted?: ReadonlySet<string>;
  /** Neither the check nor `link_edges` can say how many pages' links are not all held. */
  linksUncounted?: boolean;
  /** The time zone every time on the page is in, the reader's account's (#653). Omitted, UTC. */
  zone?: string;
}

/**
 * The check's live fixes in the groups the overview puts them in; the one it recommends is chosen from
 * `fixNow` (`recommendedFix`). AI readability withheld because the edge challenges automation: the edge
 * fix is listed first, to be confirmed, but not on an audit the site refused, whose grades are withheld
 * for that (S-610).
 */
export const triageOf = (
  check: Check,
  live: readonly Fix[],
  options: Pick<ResultOptions, 'intentional' | 'packeted'> = {},
): Triage =>
  triageFixes(live, {
    ...options,
    edgeWithheld:
      !isRefused(check) && check.ai_readability!.withheld && !aiEstimate(check) && meetsEdge(check),
  });

/** The doors' order, by the segment each opens. */
const DOOR_SEGMENTS: readonly SegmentKey[] = [
  'access',
  'nojs',
  'structure',
  'links',
  'content',
  'signals',
  'changes',
];

/**
 * Until when an audit nobody has kept stays visible, as a timestamp; null once an account keeps
 * it. `asFirstSeen` shows a since-kept check as it was at its finish (see ResultOptions).
 */
export function keptUntilOf(d: ViewDataset, check: Check, asFirstSeen = false): string | null {
  if (siteOf(d, check).account_id !== null && !asFirstSeen) return null;
  return (
    check.expires_at ?? new Date(instant(check.finished_at!) + ANONYMOUS_VISIBLE_MS).toISOString()
  );
}

const CADENCE: Record<string, string> = {
  weekly: 'weekly',
  monthly: 'monthly',
  on_deploy: 'on each deploy',
};

export function resultView(
  d: ViewDataset,
  checkId: string,
  {
    map,
    plan = 'free',
    asFirstSeen = false,
    segmentHref,
    fixHref = () => '#',
    mapHref = '#',
    intentional,
    packeted,
    linksUncounted = false,
    zone = 'UTC',
  }: ResultOptions,
): ResultView {
  const stored = findCheck(d, checkId);
  if (stored.status !== 'finished' && stored.status !== 'partial') {
    throw new Error(
      `Check ${stored.id} is ${stored.status}; the Result screen shows finished checks`,
    );
  }
  const refused = isRefused(stored);
  // A grade refused for `crawl_refused` is empty below, whatever is stored beside the reason (S-631).
  const check = refused ? withoutGrades(stored) : checkShown(stored);
  // The pages that answered without a 429: every count of pages read on this screen (refused.ts).
  const read = refused ? pagesRead(d, check).length : 0;
  const site = siteOf(d, check);
  const fixes = fixesShownAt(d, check);
  // a pending AI effect names fixes of this site by fingerprint, resolved or not
  const siteFixes = d.fixes.filter((x) => x.site_id === check.site_id);
  const opened = new Set(openFixes(d, check, plan).map((f) => f.id));
  const isOpen = (f: Fix) => opened.has(f.id);
  const pageRows = d.page_results.filter((p) => p.check_id === check.id);
  // The pages the Without-JS segment lists: every page with a measurement (a check at the
  // Readable-point grade version measures pages outside the crawler sample; note 110).
  const measuredWithoutJs = pageRows.filter((p) => p.without_js);
  const statuses = pageRows.map((p) => p.status_code);
  const notFound = notFoundIn(statuses);
  const noFix = noFixKind({
    pagesAnswered: pageRows.length,
    pagesServed: statuses.filter((status) => status === 200).length,
    graded: check.technical_seo!.grade !== null,
    aiUnmeasured: check.crawlers.filter(isAi).filter((c) => c.verdict === 'not_measured').length,
    // A crawl the site refused left pages unread, so no fix is not a clean bill (S-610).
    everySectionMeasured: !refused && everySectionMeasured(check),
  });
  const notServed = noFix === 'not-served';
  const grades = grade(check, fixes, isOpen, notServed, plan !== 'free');
  const coverage = check.coverage!;
  const sampled = refused ? testedCoverage(d, check) : sampledCoverage(d, check);
  // The grade as shown: an estimated one is not withheld, though the stored check is.
  const withheld = grades[1].withheld;
  const clean = !withheld && fixes.length === 0;
  // The crawler table stays for a check the engine withheld, estimated or not.
  const rows = clean || check.ai_readability!.withheld ? crawlerRows(check) : null;
  const crawlers =
    rows && refused
      ? rows.map((r, i) => ({
          ...r,
          tested: testedOf(check.crawlers[i]!),
          // A crawler known from robots.txt alone read no page, so it has no share of their text.
          text: r.evidence === 'declared' ? NO_TEXT_SHARE : r.text,
        }))
      : rows;
  const keptUntil = keptUntilOf(d, check, asFirstSeen);
  const kept = keptUntil === null;
  const cadence = site.schedule ? (CADENCE[site.schedule.cadence] ?? null) : null;
  const triage = triageOf(check, fixes, { intentional, packeted });
  // The one page of the crawl, when its HTML holds no text before JavaScript runs.
  const shell =
    !refused &&
    coverage.pages_crawled === 1 &&
    pageRows.length === 1 &&
    pageRows[0]!.without_js?.state === 'empty_shell'
      ? pageRows[0]!.without_js
      : null;
  // Only a fix that can be reproduced, safely acted on and retested is recommended first, or the
  // edge fix to confirm; and of those, only one that moves a grade.
  const head = recommendedFix(triage, siteFixes);
  const top = head?.fix;
  // With no fix eligible, a check that did not measure everything says that first.
  const noneMoves =
    fixes.length > 0 &&
    !fixes.some((f) => movesGrade(f, siteFixes)) &&
    (triage.fixNow.length > 0 || refused || noFix !== 'unmeasured');
  const first: ResultView['first'] = top
    ? head?.confirm
      ? confirmCard(check, top, openFix(top, siteFixes), kept, fixHref)
      : {
          kind: 'fix',
          title: top.title,
          cardTitle: titleAmong(top, fixes),
          body: fixFirstBody(check, top, siteFixes, plan),
          href: fixHref(top.id),
          ...stepsOf(openFix(top, siteFixes)),
          evidence: evidenceOf(top),
          confirm: null,
        }
    : notServed
      ? notServedCard(check, statuses, kept)
      : noneMoves
        ? noGradeMoveCard(fixes.length)
        : noFix === 'unmeasured'
          ? !refused
            ? unmeasuredCard(check, kept, fixes.length)
            : fixes.length > 0
              ? reviewCard(triage, siteFixes, fixHref)
              : refusedNoFixCard(check, read, sampled.tested, kept)
          : fixes.length > 0
            ? reviewCard(triage, siteFixes, fixHref)
            : allClear(check, kept, cadence, measuredWithoutJs);

  const measured = measuredCoverage(d, check);
  const checked = {
    access: accessDoor(check, fixes, isOpen, sampled),
    withoutJs: withoutJsDoor(
      check,
      fixes,
      isOpen,
      measured,
      measuredWithoutJs,
      kept && plan !== 'free',
    ),
    structure: structureDoor(check, fixes, isOpen, notServed),
    links: linksDoor(d, check, linksUncounted),
    content: contentDoor(check, fixes, isOpen),
    signals: signalsDoor(check, notServed),
    changes: changesDoor(d, check, kept, cadence, zone),
  };
  const doors = refused
    ? refusedDoors(d, check, checked, sampled, measured, (s) => fixCount(check, fixes, s, isOpen))
    : [
        checked.access,
        checked.withoutJs,
        checked.structure,
        checked.links,
        checked.content,
        checked.signals,
        checked.changes,
      ];

  return {
    state: 'result',
    variant: withheld ? 'withheld' : grades[1].estimated ? 'estimated' : clean ? 'clean' : 'issues',
    domain: site.host,
    crawledLine: refused
      ? readLine(check, read)
      : crawledLine(
          check,
          notServed ? pageRows.length : null,
          pageRows.map((p) => p.status_code),
        ),
    jobs:
      check.status === 'partial'
        ? (jobLinesOf(d, check, (iso) => iso, notFound) ?? []).map((l) =>
            endedJobSentence(l, coverage),
          )
        : null,
    refusal: refused ? refusalSentence(read) : null,
    read: refused ? pagesReadView(d, check, fixes.length) : null,
    emptyPage: shell !== null,
    // "Is a competitor this readable?" would say how readable the site is, which a refusal left unknown.
    competitorPrompt:
      !refused && check.crawlers.filter(isAi).some((c) => c.verdict !== 'not_measured'),
    crawledAt: dateTimeZoned(check.finished_at!, zone),
    keptUntil: keptUntil ? dayTimeZoned(keptUntil, zone) : null,
    grades,
    decision: {
      ...(refused
        ? refusedDecision(check, first, sampled, read)
        : decisionOf(check, first, top ?? null, sampled)),
      ...(shell && {
        verdict: `${count(shell.raw_words)} of ${count(shell.rendered_words)} ${plural(shell.rendered_words, 'word', 'words')} ${plural(shell.raw_words, 'is', 'are')} in the HTML. The content appears only after JavaScript runs.`,
      }),
    },
    first,
    doors: doors.map((door, i) =>
      // The keep door asks for an email; every other door opens its segment.
      door.keep || !segmentHref ? door : { ...door, href: segmentHref(DOOR_SEGMENTS[i]!) },
    ),
    triage: {
      fixNow: triage.fixNow.map((t) => t.fix.id),
      needsReview: triage.needsReview.map((t) => ({ id: t.fix.id, reasons: t.reasons })),
      opportunities: triage.opportunities.map((t) => t.fix.id),
    },
    fixes: fixes.length
      ? {
          total: fixes.length,
          open: fixes.filter(isOpen).length,
          pro: fixes.filter((f) => !isOpen(f)).length,
          summary: fixesSummary(
            fixes.filter(isOpen).length,
            fixes.filter((f) => !isOpen(f)).length,
            plan,
          ),
          rows: fixRows(
            fixes,
            siteFixes,
            isOpen,
            fixHref,
            kept ? ACCOUNT_ACTIONS.plan.route : '#pro',
            segmentHref?.('structure') ?? null,
            // An effect is points of a grade, and a refused audit gives neither (S-610).
          ).map((r) => (refused ? { ...r, points: 'not graded' } : r)),
        }
      : null,
    crawlers,
    textLine:
      crawlers && !refused && !hasTextShare(crawlers)
        ? textWithoutJsLine(check.without_js?.site_text_share)
        : null,
    map: {
      served: !noPageServed(statuses),
      pages: refused ? read : coverage.pages_crawled,
      links: check.structure!.internal_links,
      // With no link read, or most pages refused, a zero would read as none found.
      orphans:
        !refused && sectionMeasured(check, 'structure') ? check.structure!.orphan_pages : null,
      href: mapHref,
      ...(map && drawsMap(map)
        ? { nodes: map.nodes, positions: map.positions }
        : { nodes: null, positions: null, ...(map && { dot: true as const }) }),
    },
  };
}

/**
 * What a partial check did not finish, in one sentence built from its own figures; null for a
 * finished check. The parts: pages found and not crawled, AI crawlers with no measurement, and
 * sampled pages with a crawler test that measured nothing. Text without JavaScript is not one: a
 * finished check can lack it too, so it is not why a check is partial.
 *
 * The pages found are counted as the crawled line above it counts them (`crawledLine`): an address that
 * answered 404 or 410 is off the total and is named after it. A refused audit's line keeps every address
 * found (refused.ts `readLine`), so its notice does too.
 */
export function partialNotice(d: ViewDataset, checkId: string): string | null {
  const check = findCheck(d, checkId);
  if (check.status !== 'partial' || !check.coverage) return null;
  const { pages_crawled, pages_discovered } = check.coverage;
  const notFound = isRefused(check)
    ? 0
    : notFoundIn(d.page_results.filter((p) => p.check_id === check.id).map((p) => p.status_code));
  const uncrawled = pages_discovered - pages_crawled;
  const found = pages_discovered - notFound;
  const unmeasured = check.crawlers.filter(isAi).filter((c) => c.verdict === 'not_measured');
  const sampled = d.page_results.filter((p) => p.check_id === check.id && p.sampled);
  const untested = sampled.filter((p) => p.crawlers_reached === null).length;
  const parts = [
    uncrawled > 0
      ? `${count(uncrawled)} of the ${count(found)} ${plural(found, 'page', 'pages')} found ${plural(uncrawled, 'was', 'were')} not crawled${
          notFound
            ? `, and ${count(notFound)} ${plural(notFound, 'address', 'addresses')} that answered not found or gone ${plural(notFound, 'is', 'are')} not in this total`
            : ''
        }`
      : null,
    unmeasured.length
      ? `${listOf(unmeasured.map((c) => c.ua))} ${plural(unmeasured.length, 'was', 'were')} not measured`
      : null,
    untested
      ? `crawler tests did not finish on ${count(untested)} of the ${count(sampled.length)} sampled ${plural(sampled.length, 'page', 'pages')}`
      : null,
  ].filter((x): x is string => x !== null);
  return parts.length
    ? `This audit is partial: ${parts.join('; ')}.`
    : 'This audit is partial: a part of the crawl or of the crawler tests did not finish.';
}

/** The states around a result: a check that has not run, one that failed, one that expired. */
export function resultStateView(d: ViewDataset, checkId: string, now?: string): ResultPageView {
  const check = findCheck(d, checkId);
  const domain = siteOf(d, check).host;
  if (check.status === 'queued' || check.status === 'deferred') {
    return { state: 'empty', domain, queuedAt: dateTimeUtc(check.queued_at) };
  }
  if (check.status === 'failed') {
    return {
      state: 'error',
      domain,
      failedAt: dateTimeUtc(check.finished_at!),
      reason: check.failure_reason!,
    };
  }
  if (now && check.expires_at && instant(now) >= instant(check.expires_at)) {
    return {
      state: 'expired',
      domain,
      expiredAt: dateTimeUtc(check.expires_at),
      crawledAt: dateTimeUtc(check.finished_at!),
    };
  }
  throw new Error(
    `Check ${check.id} is ${check.status}, not a state the Result screen stands in for`,
  );
}

export { crawlerRows, fixCount };
export type { CrawlerResult };

/** The Overview's first-fix card: the packet's steps and its prompt, as the section page shows them. */
const stepsOf = (o: OpenFixView) => ({ steps: o.packet, prompt: o.prompt });

export { AI_READABILITY_LABEL, ANONYMOUS_VISIBLE_MS };
