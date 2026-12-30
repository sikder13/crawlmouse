/**
 * Readable without JavaScript (Final-Seg-JS) as data: how much of each measured page's text is in
 * the HTML the server sends, template by template, and the two responses behind each page the
 * check kept (the untagged control fetch, and the rendering browser's).
 */
import type { AccessTest, Check, FixSection, PageResult } from '@crawlmouse/types/v2';
import { findCheck } from '../../fixtures';
import { AI_WAITING } from '../effect-headline';
import { listOf, listSome, percent, templateNoun, testedAt, timeOfDay } from '../../format';
import {
  EDGE_SENTENCE,
  READABLE_SHARE,
  clientRenderedTemplates,
  isAi,
  isAllowed,
  meetsEdge,
  pagesReadSentence,
  readableSampleSentence,
  withoutJsTitle,
} from '../../sentences';
import { capitalise, count, numberWord, plural } from '../../words';
import { measuredCoverage, type CoverageView, type DoorView } from '../result';
import { sectionFixes, type SectionFixesView } from './fixes';
import { SEGMENTS, segmentFrame, type SegmentFrame, type SegmentOptions } from './frame';
import type { ViewDataset } from '../../fixtures';

export interface NoJsEvidence {
  title: string;
  caption: string;
  /** What the server sent: the control fetch's start, then its word count. */
  raw: string;
  /** What a browser shows after scripts run; null when the record holds no browser response. */
  rendered: string | null;
  /** Said in place of `rendered` when it is null: the browser's count, and that its text is not kept. */
  browserNote: string | null;
}

export interface NoJsRow {
  /** The page's URL, unique on the page. */
  id: string;
  path: string;
  section: string;
  raw: string;
  rendered: string;
  share: string;
  percent: number;
  status: { state: DoorView['pill']['state']; label: string };
  evidence: NoJsEvidence | null;
}

export interface NoJsView {
  frame: SegmentFrame;
  headline: { title: string; pill: DoorView['pill']; body: string };
  tiles: { label: string; value: string; note: string | null }[];
  /** FACTS K9: which pages were measured, and what Pro measures. */
  measuredSet: string;
  /** How many of the measured pages this record lists; null when it lists them all. */
  recordLine: string | null;
  /**
   * How many of the rendered pages behind the site's share reached the render cap, so may have been read
   * while still loading (`without_js.reached_render_cap`); null when none did or the check holds no count.
   */
  capLine: string | null;
  /**
   * What Readable was measured on, and the floor that withheld it as a range, from the check's
   * `without_js.readable` (CTO note 058); null when the check records none.
   */
  readableLine: string | null;
  /** The Pro offer's label: every page, and the CSV. */
  proLabel: string;
  rows: NoJsRow[];
  /** The row open when the page loads. */
  initial: string | null;
  /** Said for a selected page whose responses are not in the record. */
  missing: string;
  coverage: CoverageView;
  fixes: SectionFixesView;
  fixesNote: string | null;
  keep: { title: string; sub: string } | null;
}

type JsTextState = NonNullable<PageResult['without_js']>['state'];

const STATUS: Record<JsTextState, NoJsRow['status']> = {
  readable: { state: 'ok', label: 'readable' },
  partial: { state: 'warn', label: 'partial' },
  empty_shell: { state: 'bad', label: 'empty shell' },
};

const pathOf = (url: string) => new URL(url).pathname;

/** In place of the browser's text the audit does not keep: the count the render step recorded. */
function browserNoteOf(renderedWords: number): string {
  if (renderedWords === 0)
    return 'A browser showed no words; the audit does not keep a browser’s text.';
  return `A browser showed ${count(renderedWords)} ${plural(renderedWords, 'word', 'words')}; the audit counted ${plural(renderedWords, 'it', 'them')} but does not keep a browser’s text.`;
}

/**
 * The page's two responses: the untagged control's (not the tagged canary's, also sent with no
 * crawler `ua`) and the rendering browser's. With the control's alone, the browser side is said
 * from the page's rendered count; with no control, there is nothing to show.
 */
function evidenceOf(
  tests: readonly AccessTest[],
  page: PageResult,
  zone?: string,
): NoJsEvidence | null {
  const url = page.url;
  const control = tests.find(
    (t) =>
      t.ua === null &&
      t.page_url === url &&
      t.source_ip_class === 'fly_egress' &&
      t.identity_role === 'control',
  );
  const render = tests.find(
    (t) => t.ua === null && t.page_url === url && t.source_ip_class === 'browser_rendering',
  );
  if (!control) return null;
  const side = (t: AccessTest) =>
    [t.body_excerpt ?? '', t.word_count === null ? null : `${count(t.word_count)} words.`]
      .filter((x) => x !== null)
      .join('\n\n');
  return {
    title: `Evidence · ${pathOf(url)} · ${timeOfDay((render ?? control).tested_at, zone)}`,
    caption: render
      ? 'left, what the server sent · right, what a browser shows after scripts run'
      : 'left, what the server sent · right, what the audit kept of what a browser shows',
    raw: side(control),
    rendered: render ? side(render) : null,
    browserNote: render ? null : browserNoteOf(page.without_js!.rendered_words),
  };
}

/** The AI letter is withheld because the crawl was cut short before it read enough pages. */
const cutShort = (check: Check) =>
  check.ai_readability?.withheld_reasons.includes('too_few_pages_read') ?? false;

/**
 * The line for pages read at the render cap, from the check's own count; null when there are none.
 * S-08: a render that reached its limit is uncertainty, so the line says "could not confirm" and how
 * many pages it affects.
 */
function capLineOf(w: NonNullable<Check['without_js']>): string | null {
  const cap = w.reached_render_cap;
  if (!cap || cap.pages === 0) return null;
  return `Could not confirm ${count(cap.pages)} of the ${count(cap.of)} rendered ${plural(cap.of, 'page', 'pages')} behind this share: ${plural(cap.pages, 'it', 'they')} reached the ${cap.cap_ms / 1000} s render limit and ${plural(cap.pages, 'was read as it stood', 'were read as they stood')}, possibly still loading.`;
}

/** The headline: its title from the rule the Result door shares (`withoutJsTitle`), and the pill. */
function headline(check: Check, rows: readonly PageResult[]) {
  const share = check.without_js!.site_text_share;
  const pill: DoorView['pill'] = {
    state: share >= READABLE_SHARE ? 'ok' : 'warn',
    label: `${percent(share)}% site-wide`,
  };
  return { pill, title: withoutJsTitle(check, rows) };
}

function body(
  check: Check,
  known: string[] | null,
  rows: readonly PageResult[],
  zone?: string,
): string {
  const thin = known ?? [];
  const ai = check.crawlers.filter(isAi);
  const readers = ai.filter((c) => isAllowed(c.verdict)).map((c) => c.ua);
  const outside = ai.filter((c) => !isAllowed(c.verdict)).map((c) => c.ua);
  const templates = check.coverage!.templates;
  const nounOf = (k: string) => templateNoun(templates.find((t) => t.template_key === k)!.label);
  const parts: string[] = [];
  if (known === null && meetsEdge(check)) {
    parts.push(
      `${EDGE_SENTENCE} from our published IPs, tagged or not, so this was measured with a rendering browser rather than as the crawlers.`,
    );
  } else if (known === null) {
    parts.push(
      'Not every template was read by an AI crawler, so their responses cannot say which templates arrive empty; this share was measured with a rendering browser.',
    );
  } else if (readers.length) {
    parts.push(
      `${listOf(readers)} read the HTML your server sends and do not run scripts${outside.length ? `; ${listOf(outside)} would too, once they get in` : ''}.`,
    );
  }
  for (const key of thin) {
    const measured = rows.filter((r) => r.template_key === key);
    const noun = nounOf(key);
    if (measured.length) {
      const words = (pick: (r: PageResult) => number) =>
        listOf(measured.map((r) => count(pick(r))));
      parts.push(
        `On ${measured.length === 1 ? pathOf(measured[0]!.url) : `the ${numberWord(measured.length)} ${noun.pages} measured`}, that HTML holds ${words((r) => r.without_js!.raw_words)} words; a browser renders ${words((r) => r.without_js!.rendered_words)}.`,
      );
    }
    const pages = templates.find((t) => t.template_key === key)!.pages;
    parts.push(`All ${count(pages)} ${noun.pages} share the template.`);
  }
  if (thin.length) {
    const fine = templates.filter((t) => !thin.includes(t.template_key));
    if (fine.length) {
      const names = fine.map((t) => templateNoun(t.label).inList);
      parts.push(
        `The ${listSome(names)} ${plural(fine.length, 'is', 'are')} fine${thin.length === 1 ? ', so this is one template, not a site-wide problem' : ''}.`,
      );
    }
  } else if (known !== null || !meetsEdge(check)) {
    parts.push(
      `${percent(check.without_js!.site_text_share)}% of what a browser shows is there before scripts run.`,
    );
  }
  if (check.tested_at) parts.push(`Measured ${testedAt(check.tested_at, zone)}.`);
  if (cutShort(check)) parts.push(pagesReadSentence(check));
  return parts.join(' ');
}

/** "No Pro-only fixes in this section. The three free fixes of this audit are this one, …". */
function fixesNote(fixes: SectionFixesView): string | null {
  if (!fixes.open.length || fixes.proCount) return null;
  const segmentOf = (s: FixSection) => Object.values(SEGMENTS).find((m) => m.section === s)!.tab;
  const free = fixes.open.length + fixes.openElsewhere.length;
  const others = fixes.openElsewhere.map(
    (f) => `${f.title.replace(/^./u, (c) => c.toLowerCase())} in ${segmentOf(f.section)}`,
  );
  const here = fixes.open.length === 1 ? 'this one' : `these ${numberWord(fixes.open.length)}`;
  return `No Pro-only fixes in this section. The ${numberWord(free)} free ${plural(free, 'fix', 'fixes')} of this audit ${plural(free, 'is', 'are')} ${
    others.length
      ? `${here}, ${others
          .slice(0, -1)
          .map((o) => `${o}, `)
          .join('')}and ${others.at(-1)}`
      : here
  }.`;
}

/**
 * The page of a check with no site-wide share (`without_js` null). What it says of the pages is
 * counted from the check's page rows; what it says of AI readability is read from the grade.
 */
function notMeasured(
  d: ViewDataset,
  check: Check,
  coverage: NonNullable<Check['coverage']>,
  frame: SegmentFrame,
  options: SegmentOptions,
): NoJsView {
  const fixes = sectionFixes(d, check, 'without_js', options.plan);
  const measured = d.page_results.filter((p) => p.check_id === check.id && p.without_js);
  const n = measured.length;
  const pages = `${capitalise(numberWord(n))} ${plural(n, 'page', 'pages')}`;
  const record =
    n === 0
      ? 'No page in this audit’s record has its text measured without JavaScript, so there is no share to show.'
      : `${pages} in this audit’s record ${plural(n, 'has its', 'have their')} text measured without JavaScript, but the audit recorded no site-wide share, so there is none to show.`;
  const aiWaits = check.ai_readability?.withheld_reasons.includes('readable_unmeasured');
  return {
    frame,
    headline: {
      title: 'Text without JavaScript was not measured in this audit.',
      pill: { state: 'neutral', label: 'not measured' },
      body: [
        record,
        aiWaits ? `${AI_WAITING.readable_unmeasured}.` : '',
        cutShort(check) ? pagesReadSentence(check) : '',
      ]
        .filter(Boolean)
        .join(' '),
    },
    tiles: [
      {
        label: 'Pages measured',
        value: `${count(n)} of ${count(coverage.pages_discovered)}`,
        note: null,
      },
    ],
    measuredSet:
      n === 0
        ? 'No page was measured without JavaScript.'
        : `${pages} measured without JavaScript; no site-wide share was recorded.`,
    recordLine: null,
    capLine: null,
    readableLine: null,
    proLabel: 'CSV with Pro',
    rows: [],
    initial: null,
    missing: 'The audit kept no response for this page.',
    coverage: {
      tested: n,
      total: coverage.pages_discovered,
      groups: new Set(measured.map((p) => p.template_key)).size,
    },
    fixes,
    fixesNote: frame.offerHref === null ? null : fixesNote(fixes),
    keep: frame.keptUntil
      ? {
          title:
            'Keep this audit: an email when a template stops shipping its text, and every fix for 14 days.',
          sub: `One email creates a free account that re-checks monthly, with 14 days of Pro to start, including CSV and PDF export. Otherwise this page expires ${frame.keptUntil}.`,
        }
      : null,
  };
}

export function nojsView(d: ViewDataset, checkId: string, options: SegmentOptions = {}): NoJsView {
  const check = findCheck(d, checkId);
  const coverage = check.coverage;
  if (!coverage) {
    throw new Error(`Check ${check.id} has no coverage; the segments show graded checks`);
  }
  const frame = segmentFrame(d, checkId, 'nojs', options);
  if (!check.without_js) return notMeasured(d, check, coverage, frame, options);
  // Every page is a paid plan's: offered to a reader who is offered Pro (`offerHref`), and not said
  // to a reader on a paid plan, whose full-render control sits under this line (note 138).
  const proClause =
    frame.offerHref === null
      ? '.'
      : '; every page, up to 500 pages a run, with Pro (10 full renders a month; Agency 30).';
  const templates = coverage.templates;
  const order = (k: string) => templates.findIndex((t) => t.template_key === k);
  const measured = d.page_results
    .filter((p) => p.check_id === check.id && p.without_js)
    .sort((a, b) => order(a.template_key) - order(b.template_key));
  const tests = d.access_tests.filter((t) => t.check_id === check.id);
  const known = clientRenderedTemplates(check);
  const thin = known ?? [];
  const rows: NoJsRow[] = measured.map((p) => {
    const t = templates.find((x) => x.template_key === p.template_key)!;
    const w = p.without_js!;
    return {
      id: p.url,
      path: pathOf(p.url),
      section: t.template_key === '/' ? t.label : `${t.label} · ${count(t.pages)}`,
      raw: count(w.raw_words),
      rendered: count(w.rendered_words),
      share: `${percent(w.text_share)}%`,
      percent: percent(w.text_share),
      status: STATUS[w.state],
      evidence: evidenceOf(tests, p, options.zone),
    };
  });
  const featured =
    rows.find(
      (r) =>
        r.evidence && thin.some((k) => measured.find((p) => p.url === r.id)?.template_key === k),
    ) ??
    rows.find((r) => r.evidence) ??
    rows[0] ??
    null;
  const featuredPage = featured ? measured.find((p) => p.url === featured.id)! : null;
  const thinTemplate =
    thin.length === 1 ? templates.find((t) => t.template_key === thin[0]) : undefined;
  const census = coverage.sample_strategy.method === 'census';
  // What was measured without JavaScript, not the crawler sample (notes 109, 110).
  const tested = measuredCoverage(d, check);
  const readable = check.without_js?.readable;
  const withheld = d.withheld.find(
    (w) => w.check_id === check.id && w.collection === 'access_tests',
  );
  const fixes = sectionFixes(d, check, 'without_js', options.plan);
  return {
    frame,
    headline: {
      ...headline(check, measured),
      body: body(check, known, measured, options.zone),
    },
    tiles: [
      {
        label: 'Text without JavaScript, site',
        value: `${percent(check.without_js.site_text_share)}%`,
        note: null,
      },
      ...(thinTemplate
        ? [
            {
              label: `${capitalise(templateNoun(thinTemplate.label).pages)} sharing the template`,
              value: count(thinTemplate.pages),
              note: null,
            },
          ]
        : []),
      ...(featuredPage
        ? [
            {
              label: `Words on ${pathOf(featuredPage.url)}`,
              value: `${count(featuredPage.without_js!.raw_words)} raw · ${count(featuredPage.without_js!.rendered_words)} rendered`,
              note: null,
            },
          ]
        : []),
      {
        label: 'Pages measured',
        value: `${count(tested.tested)} of ${count(tested.total)}`,
        note: null,
      },
    ],
    measuredSet: readable
      ? readable.measured_pages === readable.graded_pages
        ? `Every graded page was measured without JavaScript: ${count(readable.measured_pages)} of ${count(readable.graded_pages)}.`
        : `${count(readable.measured_pages)} of the ${count(readable.graded_pages)} graded ${plural(readable.graded_pages, 'page', 'pages')} ${plural(readable.measured_pages, 'was', 'were')} measured without JavaScript, across ${count(readable.groups_measured)} of ${count(readable.groups_total)} ${plural(readable.groups_total, 'group', 'groups')}${proClause}`
      : census
        ? coverage.pages_sampled === coverage.pages_discovered
          ? 'Every page was measured without JavaScript.'
          : 'Every page crawled was measured without JavaScript.'
        : `${count(coverage.pages_sampled)} pages (at most ${coverage.sample_strategy.max_pages}), chosen across every template, measured without JavaScript${proClause}`,
    recordLine:
      rows.length < tested.tested
        ? `${count(rows.length)} of the ${count(tested.tested)} measured pages are in this record.`
        : null,
    capLine: capLineOf(check.without_js),
    readableLine: readableSampleSentence(check),
    proLabel: census
      ? 'CSV with Pro'
      : `All ${count(coverage.pages_discovered)} pages and CSV with Pro`,
    rows,
    initial: featured?.id ?? null,
    missing: withheld
      ? `This record holds ${count(withheld.included)} of the ${count(withheld.total)} responses the audit kept, and this page’s are not among them.`
      : 'The audit kept no response for this page.',
    coverage: tested,
    fixes,
    fixesNote: frame.offerHref === null ? null : fixesNote(fixes),
    keep: frame.keptUntil
      ? {
          title: `Keep this audit: an email when ${
            thin.length
              ? `the ${listOf(thin.map((k) => templateNoun(templates.find((t) => t.template_key === k)!.label).adjective))} ${plural(thin.length, 'template starts', 'templates start')} shipping ${plural(thin.length, 'its', 'their')} text`
              : 'a template stops shipping its text'
          }, and every fix for 14 days.`,
          sub: `One email creates a free account that re-checks monthly, with 14 days of Pro to start, including CSV and PDF export. Otherwise this page expires ${frame.keptUntil}.`,
        }
      : null,
  };
}
