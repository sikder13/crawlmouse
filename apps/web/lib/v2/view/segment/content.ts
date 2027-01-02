/**
 * Content an answer engine can quote (Final-Seg-Content) as data: the five quotability checks by
 * section, the pages in the record that fail each, and the first words a crawler reads of one of
 * them. Sentences about the checks are built from their counts.
 */
import { wholeScore } from '../../letters';
import type { Check, ContentCheck } from '@crawlmouse/types/v2';
import { ContentCheckSchema } from '@crawlmouse/types/v2';
import { findCheck, fixesShownAt } from '../../fixtures';
import { listOf, templateNoun, testedAt } from '../../format';
import { EDGE_SENTENCE, meetsEdge } from '../../sentences';
import { capitalise, count, numberWord, plural } from '../../words';
import { isFreeFix } from '../free-fixes';
import type { CoverageView, DoorView } from '../result';
import { sectionFixes, type SectionFixesView } from './fixes';
import { aiUnmeasured, formatPoints } from '../effect-headline';
import { segmentFrame, type SegmentFrame, type SegmentOptions } from './frame';
import type { ViewDataset } from '../../fixtures';

export interface ContentCell {
  id: string;
  /** The section's name, for the cell's accessible name. */
  section: string;
  /** "9 of 42", or "yes" / "no" for a one-page section. */
  text: string;
  state: 'ok' | 'warn' | 'bad';
  /** Paths of the pages in this record that fail the check, in this section. */
  failing: string[];
  /** The first words a crawler reads of the first failing page the check kept a render of. */
  evidence: { title: string; text: string } | null;
}

export interface ContentRow {
  check: ContentCheck;
  label: string;
  why: string;
  /** One per section, in the coverage's order; null where the check does not apply. */
  cells: (ContentCell | null)[];
}

export interface ContentView {
  frame: SegmentFrame;
  headline: { title: string; pill: DoorView['pill']; body: string };
  tiles: { label: string; value: string; note: string | null }[];
  grid: {
    /** Named by how many checks the contract defines, whether or not this audit recorded each. */
    title: string;
    columns: { key: string; label: string }[];
    rows: ContentRow[];
    /** The checks this audit did not record, said rather than left out silently. */
    notChecked: string | null;
  } | null;
  initial: string | null;
  /** Said for a selected cell with no failing page in the record. */
  noFailing: string;
  coverage: { pages: CoverageView } | { read: string };
  fixes: SectionFixesView;
  fixesNote: string | null;
  /** When the checks ran, under the table they fill: "Measured 25 Oct 2026 at 02:33 UTC." */
  measured: string | null;
  keep: { title: string; sub: string } | null;
}

/** The five checks as the locked page names them, and why each matters to an answer engine. */
export const CONTENT_CHECKS: Record<ContentCheck, { label: string; why: string }> = {
  direct_answer_150: {
    label: 'A direct answer in the first 150 words',
    why: 'The sentence that gets quoted',
  },
  question_headings: {
    label: 'Headings phrased as the question',
    why: 'How the engine matches a query to a passage',
  },
  schema_with_description: {
    label: 'Product or Article schema with a description',
    why: 'Price, availability and author as structured facts',
  },
  author_and_date: {
    label: 'Author and date visible',
    why: 'Engines prefer dated, attributed sources',
  },
  specs_as_text: {
    label: 'Specifications as a table or list, not an image',
    why: 'Numbers in images cannot be quoted',
  },
};

/** The locked legend: ● 80% or more, ■ under 5%, ▲ between. */
const PASS = 0.8;
const FAIL = 0.05;
/** A section answers from this share of its pages, and does not below the second (the Result door's). */
const MOST = 0.75;
const SOME = 0.25;
/** The score from which the pill reads as fine (the Result door's). */
const GOOD_SCORE = 80;
/** How many words of a rendered page the evidence shows. */
const FIRST_WORDS = 150;

type Row = { template_key: string; passing: number; total: number };

const stateOf = (r: Row): ContentCell['state'] => {
  const share = r.passing / r.total;
  return share >= PASS ? 'ok' : share < FAIL ? 'bad' : 'warn';
};

/**
 * What the excerpt shown is: the first FIRST_WORDS words a crawler reads, or, where the record
 * holds fewer, how many it holds, so the caption never promises more than the pane shows.
 */
function wordsHeld(text: string): string {
  const n = [...text.matchAll(/\S+/g)].length;
  return n >= FIRST_WORDS
    ? `first ${FIRST_WORDS} words a crawler reads, rendered`
    : `the ${n} ${plural(n, 'word', 'words')} of the rendered page this record holds`;
}

/** The first `n` words of a text, its line breaks kept. */
function firstWords(text: string, n: number): string {
  const words = [...text.matchAll(/\S+/g)];
  return words.length <= n ? text : text.slice(0, words[n - 1]!.index! + words[n - 1]![0].length);
}

const lower = (s: string) => s.replace(/^./u, (c) => c.toLowerCase());

function headline(check: Check, rows: readonly Row[]): string {
  const multi = rows.filter((r) => r.total > 1);
  const nameOf = (r: Row) =>
    templateNoun(check.coverage!.templates.find((t) => t.template_key === r.template_key)!.label)
      .inList;
  const best = multi.filter((r) => r.passing / r.total >= MOST);
  // A one-page section (the homepage) is named only when it fails, so it cannot hide behind the rest.
  const worst = rows.filter((r) => r.passing / r.total < SOME);
  if (!multi.length) return 'Whether pages open with a direct answer was not checked.';
  if (best.length === multi.length && !worst.length)
    return 'Answer engines can quote every section.';
  if (!best.length) return `Few pages open with an answer an engine can quote.`;
  return worst.length
    ? `Answer engines can quote your ${listOf(best.map(nameOf))}. Not your ${listOf(worst.map(nameOf))}.`
    : `Answer engines can quote your ${listOf(best.map(nameOf))}; the rest only on some pages.`;
}

/** Two lines at most, the counts kept (CTO note 095). */
function body(check: Check, rows: readonly Row[]): string {
  const nounOf = (r: Row) =>
    templateNoun(check.coverage!.templates.find((t) => t.template_key === r.template_key)!.label)
      .pages;
  if (!rows.length)
    return 'An answer engine quotes a page when it finds a direct, self-contained statement near the top, under a heading that matches the question.';
  const each = rows.map((r) =>
    r.total === 1
      ? r.passing
        ? nounOf(r)
        : `not ${nounOf(r)}`
      : `${count(r.passing)} of ${count(r.total)} ${nounOf(r)}`,
  );
  const pass = rows.reduce((n, r) => n + r.passing, 0);
  const total = rows.reduce((n, r) => n + r.total, 0);
  return `Pages that open with a direct, quotable answer: ${listOf(each)}; ${count(pass)} of ${count(total)} in all.`;
}

/** The note above the fixes when none here is free: the free ones, Pro, and what waits on them. */
/** The Pro fixes of this section: the ones Free does not open. */
function proFixes(d: ViewDataset, check: Check) {
  return fixesShownAt(d, check).filter((f) => f.section === 'content' && !isFreeFix(d, check, f));
}

/** A Pro fix whose AI effect waits on other fixes, and the numbers of those fixes. */
function waitsOn(d: ViewDataset, f: ReturnType<typeof proFixes>[number]): number[] {
  if (f.effect.ai_readability !== null || aiUnmeasured(f)) return [];
  return f.effect.ai_readability_pending_on
    .map((fp) => d.fixes.find((x) => x.fingerprint === fp)?.number)
    .filter((x): x is number => x !== undefined);
}

/**
 * One line above the Pro fixes (CTO note 095): how many there are, what each adds now when they all
 * add the same, and which fixes their AI effect waits on. Built from the fixes' own effects.
 */
function fixesNote(d: ViewDataset, check: Check, fixes: SectionFixesView): string | null {
  if (fixes.open.length || !fixes.proCount) return null;
  const more = fixes.openElsewhere.length ? 'more ' : '';
  const lead = `${capitalise(numberWord(fixes.proCount))} ${more}${plural(fixes.proCount, 'fix', 'fixes')} on Pro.`;
  const pro = proFixes(d, check);
  const seo = pro.map((f) => f.effect.technical_seo);
  const shown = seo.map((x) => (x === null ? null : formatPoints(x)));
  const same = shown.length > 0 && shown.every((x) => x !== null && x === shown[0]);
  // formatPoints prints "+1"; the sentence says the figure without its sign.
  const each = same ? shown[0]!.replace(/^\+/, '') : null;
  const adds = each
    ? `Each adds ${each} Technical SEO ${each === '1' ? 'point' : 'points'} now`
    : null;
  const pending = pro.filter((f) => waitsOn(d, f).length);
  const waits = [...new Set(pending.flatMap((f) => waitsOn(d, f)))].sort((a, b) => a - b);
  const who =
    pending.length === pro.length
      ? 'their AI effect is'
      : `the AI effect of ${numberWord(pending.length)} of them is`;
  const wait = pending.length
    ? `${who} estimated after ${plural(waits.length, 'fix', 'fixes')} ${listOf(waits.map(String))}`
    : null;
  const tail =
    adds && wait ? `${adds}; ${wait}.` : adds ? `${adds}.` : wait ? `${capitalise(wait)}.` : '';
  return [lead, tail].filter(Boolean).join(' ');
}

/**
 * The Pro rows' effects, short: "+1 SEO" where the AI effect waits on other fixes, since the note
 * above says which, once (CTO note 095). Any other row keeps its full words.
 */
function shortProPoints(d: ViewDataset, check: Check, fixes: SectionFixesView): SectionFixesView {
  const pro = proFixes(d, check);
  return {
    ...fixes,
    pro: fixes.pro.map((p) => {
      const f = pro.find((x) => x.id === p.key);
      const seo = f?.effect.technical_seo ?? null;
      const shown = seo === null ? null : formatPoints(seo);
      return f && shown && waitsOn(d, f).length ? { ...p, points: `${shown} SEO` } : p;
    }),
  };
}

export function contentView(
  d: ViewDataset,
  checkId: string,
  options: SegmentOptions = {},
): ContentView {
  const check = findCheck(d, checkId);
  const coverage = check.coverage;
  if (!coverage)
    throw new Error(`Check ${check.id} has no coverage; the segments show graded checks`);
  const frame = segmentFrame(d, checkId, 'content', options);
  const fixes = shortProPoints(d, check, sectionFixes(d, check, 'content', options.plan));
  const templates = coverage.templates;
  const here = fixes.open.length + fixes.proCount;
  const keepFor = (what: string) =>
    frame.keptUntil
      ? {
          title: `Keep this audit: an email when ${what} gains or loses its quotable opening, and ${here > 1 ? `all ${numberWord(here)} fixes` : here === 1 ? 'its fix' : 'every fix'} for 14 days.`,
          sub: `One email creates a free account that re-checks monthly, with 14 days of Pro to start. Otherwise this page expires ${frame.keptUntil}.`,
        }
      : null;
  const content = check.content;
  if (!content) {
    return {
      frame,
      headline: {
        title: 'Whether pages open with a quotable answer was not measured.',
        pill: { state: 'neutral', label: 'not measured' },
        body: meetsEdge(check)
          ? `${EDGE_SENTENCE}, so whether the pages open with a quotable answer could not be measured.`
          : 'Whether the pages open with a quotable answer was not measured in this audit.',
      },
      tiles: [],
      grid: null,
      initial: null,
      noFailing: '',
      coverage: { read: 'No page was read for these checks.' },
      fixes,
      fixesNote: null,
      measured: null,
      keep: keepFor('a page'),
    };
  }
  const order = (k: string) => templates.findIndex((t) => t.template_key === k);
  const rowsOf = (c: ContentCheck): Row[] =>
    (content.checks.find((x) => x.check === c)?.by_template ?? [])
      .filter((r) => r.total > 0)
      .sort((a, b) => order(a.template_key) - order(b.template_key));
  const direct = rowsOf('direct_answer_150');
  const pages = d.page_results.filter((p) => p.check_id === check.id);
  const renders = d.access_tests.filter(
    (t) => t.check_id === check.id && t.ua === null && t.source_ip_class === 'browser_rendering',
  );
  const nameOf = (k: string) => templateNoun(templates.find((t) => t.template_key === k)!.label);
  const cell = (c: ContentCheck, r: Row): ContentCell => {
    const failingPages = pages.filter(
      (p) => p.template_key === r.template_key && p.content_failures?.includes(c),
    );
    const shown = failingPages
      .map((p) => ({ p, t: renders.find((t) => t.page_url === p.url && t.body_excerpt) }))
      .find((x) => x.t);
    return {
      id: `${c}|${r.template_key}`,
      section: nameOf(r.template_key).inList,
      text: r.total === 1 ? (r.passing ? 'yes' : 'no') : `${count(r.passing)} of ${count(r.total)}`,
      state: stateOf(r),
      failing: failingPages.map((p) => new URL(p.url).pathname),
      evidence: shown
        ? {
            title: `Evidence · ${new URL(shown.p.url).pathname} · ${wordsHeld(shown.t!.body_excerpt!)}`,
            text: firstWords(shown.t!.body_excerpt!, FIRST_WORDS),
          }
        : null,
    };
  };
  const recorded = ContentCheckSchema.options.filter((c) => rowsOf(c).length);
  const rows: ContentRow[] = recorded.map((c) => ({
    check: c,
    ...CONTENT_CHECKS[c],
    cells: templates.map((t) => {
      const r = rowsOf(c).find((x) => x.template_key === t.template_key);
      return r ? cell(c, r) : null;
    }),
  }));
  const missing = ContentCheckSchema.options.filter((c) => !recorded.includes(c));
  const share = (r: Row) => r.passing / r.total;
  const multi = [...direct.filter((r) => r.total > 1)].sort((a, b) => share(a) - share(b));
  const weakest = multi[0];
  const strongest = multi.length > 1 ? multi.at(-1) : undefined;
  const schema = weakest
    ? rowsOf('schema_with_description').find((r) => r.template_key === weakest.template_key)
    : undefined;
  const of = (r: Row) => `${count(r.passing)} of ${count(r.total)}`;
  const sum = (key: 'passing' | 'total') => direct.reduce((n, r) => n + r[key], 0);
  const firstCells = rows[0]?.cells.filter((c): c is ContentCell => c !== null) ?? [];
  const initial =
    (weakest && rows[0]?.check === 'direct_answer_150'
      ? firstCells.find((c) => c.id === `direct_answer_150|${weakest.template_key}`)
      : undefined) ?? firstCells[0];
  const perTemplate = templates.map((t) =>
    Math.max(
      0,
      ...content.checks.map(
        (c) => c.by_template.find((r) => r.template_key === t.template_key)?.total ?? 0,
      ),
    ),
  );
  const withheld = d.withheld.find(
    (w) => w.check_id === check.id && w.collection === 'page_results',
  );
  return {
    frame,
    headline: {
      title: headline(check, direct),
      pill:
        content.score === null
          ? { state: 'neutral', label: 'not scored yet' }
          : {
              state: content.score >= GOOD_SCORE ? 'ok' : 'warn',
              label: `${wholeScore(content.score)} / 100`,
            },
      body: body(check, direct),
    },
    tiles: [
      ...(direct.length
        ? [
            {
              label: 'Pages with a quotable opening',
              value: `${count(sum('passing'))} of ${count(sum('total'))}`,
              note: null,
            },
          ]
        : []),
      ...[weakest, strongest]
        .filter((r): r is Row => r !== undefined)
        .map((r) => ({
          label: capitalise(nameOf(r.template_key).pages),
          value: of(r),
          note: null,
        })),
      ...(weakest && schema
        ? [
            {
              label: `${capitalise(nameOf(weakest.template_key).adjective)} schema with description`,
              value: of(schema),
              note: null,
            },
          ]
        : []),
    ],
    grid: {
      title: `${capitalise(numberWord(ContentCheckSchema.options.length))} things an answer engine looks for, by section`,
      columns: templates.map((t) => ({
        key: t.template_key,
        label: t.template_key === '/' ? t.label : `${t.label} · ${count(t.pages)}`,
      })),
      rows,
      notChecked: missing.length
        ? `Not checked in this audit: ${listOf(missing.map((c) => lower(CONTENT_CHECKS[c].label)))}.`
        : null,
    },
    initial: initial?.id ?? null,
    noFailing: withheld
      ? `This record holds ${count(withheld.included)} of the ${count(withheld.total)} pages of this audit, and none of them fails this check here.`
      : 'No page in this record fails this check here.',
    coverage: {
      pages: {
        tested: perTemplate.reduce((n, p) => n + p, 0),
        total: coverage.pages_discovered,
        groups: perTemplate.filter((p) => p > 0).length,
      },
    },
    fixes,
    fixesNote: fixesNote(d, check, fixes),
    measured: check.tested_at ? `Measured ${testedAt(check.tested_at, options.zone)}.` : null,
    keep: keepFor(weakest ? `a ${nameOf(weakest.template_key).adjective} page` : 'a page'),
  };
}
