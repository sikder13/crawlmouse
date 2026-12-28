/**
 * The grade cards' sentences, and the crawler clauses the Result doors reuse, built from the data
 * rather than written about it (OPERATING-RULES §10). The functions are pure. sentences.test.ts
 * tests the wording at the structure thresholds (70 and 50), at singular and plural forms, and at
 * the branches of the next-band sentence.
 *
 * Vocabulary (FACTS I2): "blocked" only for `disallowed_by_robots` and `blocked_by_ua_rule`
 * (sentences.test.ts sweeps the verdicts for it); a challenge is a challenge, and the real crawler
 * may pass it.
 */
import { MIN_GRADEABLE_PAGES } from '@crawlmouse/types';
import {
  technicalSeoShown,
  VerdictSchema,
  type AccessCause,
  type AiReadability,
  type Check,
  type CrawlerResult,
  type Fix,
  type PageResult,
  type Verdict,
  type WithheldReason,
} from '@crawlmouse/types/v2';
import { AI_WAITING } from './view/effect-headline';
import { sectionMeasured } from './view/section-measured';
import { letterFor, nextBandFloor } from './letters';
import { listOf, percent, templateNoun } from './format';
import { capitalise, count, numberWord, plural } from './words';

type Crawler = Pick<
  CrawlerResult,
  'ua' | 'verdict' | 'cause' | 'evidence_class' | 'scored' | 'group'
>;

export const isAi = (c: Pick<CrawlerResult, 'group'>) => c.group !== 'search_engine';
export const isAllowed = (v: Verdict) => v === 'allowed' || v === 'allowed_thin';
export const isBlocked = (v: Verdict) => v === 'disallowed_by_robots' || v === 'blocked_by_ua_rule';
export const isChallenged = (v: Verdict) => v === 'challenged_ua' || v === 'refused_unverified';

/**
 * `edge_blocks_automation` in words: the access pill's, so a result names that one condition one
 * way (the CC-22 brief's "blocks all automation").
 */
export const EDGE_PILL = 'blocks all automation';
export const EDGE_SENTENCE = `The site’s edge ${EDGE_PILL}`;
export const meetsEdge = (check: Pick<Check, 'crawlers'>) =>
  check.crawlers.some((c) => c.verdict === 'edge_blocks_automation');

/** What happened to a crawler that did not get in, singular and plural. */
export function keptOut(verdict: Verdict, cause: AccessCause | null): [string, string] {
  switch (verdict) {
    case 'disallowed_by_robots':
      return ['is blocked by robots.txt', 'are blocked by robots.txt'];
    case 'blocked_by_ua_rule':
      return cause === 'cloudflare_1020'
        ? ['is blocked by a firewall rule', 'are blocked by a firewall rule']
        : ['is blocked by a rule', 'are blocked by a rule'];
    case 'challenged_ua':
      return ['gets a challenge page', 'get a challenge page'];
    case 'refused_unverified':
      return ['is admitted only from verified IPs', 'are admitted only from verified IPs'];
    case 'rate_limited':
      return ['is rate limited', 'are rate limited'];
    case 'payment_required':
      return ['is asked to pay (402)', 'are asked to pay (402)'];
    case 'edge_blocks_automation':
      return [`meets an edge that ${EDGE_PILL}`, `meet an edge that ${EDGE_PILL}`];
    case 'redirected_away':
      return ['is sent to another host', 'are sent to another host'];
    case 'not_measured':
      return ['could not be measured', 'could not be measured'];
    case 'allowed':
    case 'allowed_thin':
      throw new Error(`${verdict} is not kept out`);
  }
}

/**
 * "GPTBot is blocked by a firewall rule; PerplexityBot gets a challenge page": one clause per way
 * crawlers were kept out, in the contract's order of verdicts (`VerdictSchema`), crawlers sharing a
 * way grouped in the order they are listed.
 * A verdict resting on the site's own logs says so.
 */
export function keptOutClauses(crawlers: readonly Crawler[]): string[] {
  const groups = new Map<string, Crawler[]>();
  for (const c of crawlers.filter((x) => !isAllowed(x.verdict))) {
    const key = `${c.verdict}|${c.cause}|${c.evidence_class === 'observed'}`;
    groups.set(key, [...(groups.get(key) ?? []), c]);
  }
  // The contract's order, which is not a ranking of how bad each verdict is.
  const order = (g: Crawler[]) => VerdictSchema.options.indexOf(g[0]!.verdict);
  return [...groups.values()]
    .sort((a, b) => order(a) - order(b))
    .map((g) => {
      const [one, many] = keptOut(g[0]!.verdict, g[0]!.cause);
      const seen = g[0]!.evidence_class === 'observed' ? ', in the site’s own logs' : '';
      return `${listOf(g.map((c) => c.ua))} ${g.length === 1 ? one : many}${seen}`;
    });
}

type Reader = Pick<CrawlerResult, 'ua' | 'by_template'>;

const verdictOn = (c: Reader, key: string) =>
  c.by_template.find((t) => t.template_key === key)?.verdict;

/** For each template, in the coverage's order, which of `crawlers` read it thin; none listed is left out. */
function thinReaders(check: Check, crawlers: readonly Reader[]): [key: string, uas: string[]][] {
  return (check.coverage?.templates ?? [])
    .map((t): [string, string[]] => [
      t.template_key,
      crawlers.filter((c) => verdictOn(c, t.template_key) === 'allowed_thin').map((c) => c.ua),
    ])
    .filter(([, uas]) => uas.length > 0);
}

/**
 * The client-rendered templates, as `crawlers` saw them: read thin by at least one of them and in
 * full by none. One crawler reading a template in full is evidence its text is in the HTML.
 */
export function thinTemplates(check: Check, crawlers: readonly Reader[]): string[] {
  return thinReaders(check, crawlers)
    .map(([key]) => key)
    .filter((key) => !crawlers.some((c) => verdictOn(c, key) === 'allowed'));
}

/**
 * The client-rendered templates, as the AI crawlers' verdicts show them (`thinTemplates` over every
 * AI crawler), or null when some template was read by no AI crawler (all kept out of it, or the
 * edge blocks all automation): the verdicts then cannot say whether that template arrives empty,
 * so they are not used to say which do. Every screen that names those templates reads them here,
 * so a door and its segment cannot differ.
 */
export function clientRenderedTemplates(check: Check): string[] | null {
  const ai = check.crawlers.filter(isAi);
  const templates = check.coverage?.templates ?? [];
  const everyRead = templates.every((t) =>
    ai.some((c) => {
      const v = verdictOn(c, t.template_key);
      return v !== undefined && isAllowed(v);
    }),
  );
  return templates.length && everyRead ? thinTemplates(check, ai) : null;
}

/**
 * Whether a template's page noun is singular. The nouns are plural ("product pages") except the
 * homepage's, "the homepage": one page, which its article marks. sentences.test.ts checks every
 * noun in format.ts against that.
 */
export const isSingularNoun = (pages: string) => pages.startsWith('the ');

/** The verb for a list of page nouns: singular for one singular noun, otherwise plural. */
export const verbFor = (names: readonly string[], one: string, many: string) =>
  names.length === 1 && isSingularNoun(names[0]!) ? one : many;

const labelOf = (check: Check, key: string) =>
  check.coverage!.templates.find((t) => t.template_key === key)!.label;
const pagesOf = (check: Check, key: string) => templateNoun(labelOf(check, key)).pages;

const scoredOf = (check: Check) => check.crawlers.filter((c) => c.scored);

/** "Product pages are empty without JavaScript.", from the scored crawlers; null when none reads a template thin. */
export function thinSentence(check: Check): string | null {
  const names = thinTemplates(check, scoredOf(check)).map((k) => pagesOf(check, k));
  if (!names.length) return null;
  return `${capitalise(listOf(names))} ${verbFor(names, 'is', 'are')} empty without JavaScript.`;
}

/** A site whose text arrives this share or more without JavaScript is fine (the Result door's line). */
export const READABLE_SHARE = 0.9;

type Measured = Pick<PageResult, 'template_key' | 'without_js'>;

/**
 * What the Without-JS headline and its Result door say of the templates, from one rule so the two
 * cannot differ (CTO note 062). `pages` are the check's measured pages (`page_results[].without_js`).
 *
 * - `known`: the AI crawlers' verdicts (`clientRenderedTemplates`).
 * - `thin`: in the coverage's order, the templates thin by those verdicts, or with a measured page
 *   the render step did not put in `readable` (`empty_shell` or `partial`, engine render/state.ts).
 *   A JavaScript shell answers 200, so the crawlers read it `allowed`; its pages still measure empty.
 * - `everyShips`: whether "every template ships its text" may be said: the verdicts read every
 *   template, no template is thin, and the site share is READABLE_SHARE or more. With no share
 *   recorded, the verdicts alone decide it.
 */
export function withoutJsTemplates(
  check: Check,
  pages: readonly Measured[],
): { known: string[] | null; thin: string[]; everyShips: boolean } {
  const known = clientRenderedTemplates(check);
  const measured = new Set(
    pages
      .filter((p) => p.without_js !== null && p.without_js.state !== 'readable')
      .map((p) => p.template_key),
  );
  const thin = (check.coverage?.templates ?? [])
    .map((t) => t.template_key)
    .filter((k) => (known ?? []).includes(k) || measured.has(k));
  const share = check.without_js?.site_text_share ?? null;
  return {
    known,
    thin,
    everyShips: known !== null && !thin.length && (share === null || share >= READABLE_SHARE),
  };
}

/** "11–12%", or "12%" when the pages agree. */
function shareRange(pages: readonly Measured[]): string {
  const shares = pages.map((p) => percent(p.without_js!.text_share));
  const lo = Math.min(...shares);
  const hi = Math.max(...shares);
  return lo === hi ? `${lo}%` : `${lo}–${hi}%`;
}

/**
 * The Without-JS headline: the thin templates by name, with the share their measured pages keep;
 * "every template ships its text" only where `withoutJsTemplates` allows it; otherwise the site's
 * share. For a check with a site share (`without_js`).
 */
export function withoutJsTitle(check: Check, pages: readonly Measured[]): string {
  const { thin, everyShips } = withoutJsTemplates(check, pages);
  if (thin.length) {
    const names = listOf(thin.map((k) => templateNoun(labelOf(check, k)).adjective));
    const measured = pages.filter((p) => p.without_js !== null && thin.includes(p.template_key));
    const keeps = thin.length === 1 ? `template keeps` : `templates keep`;
    return measured.length
      ? `Your ${names} ${keeps} ${shareRange(measured)} of ${plural(thin.length, 'its', 'their')} text without JavaScript.`
      : `Your ${names} ${plural(thin.length, 'template is', 'templates are')} near-empty without JavaScript.`;
  }
  if (everyShips) return 'Every template ships its text without JavaScript.';
  return `${percent(check.without_js!.site_text_share)}% of the text is in the HTML before JavaScript runs.`;
}

// ─── Grades ───────────────────────────────────────────────────────────────────────────────────

/**
 * The fewest fixes, largest Technical SEO effect first, whose estimated points take the score to
 * the next letter band. Null at the top band, or when all the fixes together do not reach it.
 */
export function fixesToNextBand(score: number, letter: string, fixes: readonly Fix[]) {
  const target = nextBandFloor(letter);
  if (!target) return null;
  // an effect not estimated (the grade is refused) counts for nothing
  const seo = (f: Fix) => f.effect.technical_seo ?? 0;
  const bySeo = [...fixes]
    .filter((f) => seo(f) > 0)
    .sort((a, b) => seo(b) - seo(a) || (a.rank ?? 0) - (b.rank ?? 0));
  let points = 0;
  for (let i = 0; i < bySeo.length; i++) {
    points += seo(bySeo[i]!);
    if (score + points >= target.score) {
      return { fixes: bySeo.slice(0, i + 1), letter: letterFor(score + points) };
    }
  }
  return null;
}

/** "Two fixes take it to A-; one of them is open now." */
export function nextBandSentence(
  score: number,
  letter: string,
  fixes: readonly Fix[],
  isOpen: (f: Fix) => boolean,
): string | null {
  const reach = fixesToNextBand(score, letter, fixes);
  if (!reach) return null;
  const n = reach.fixes.length;
  const open = reach.fixes.filter(isOpen).length;
  const head = `${capitalise(numberWord(n))} ${plural(n, 'fix takes', 'fixes take')} it to ${reach.letter}`;
  if (n === 1) return `${head}; ${open ? 'it is open now' : 'it is on Pro'}.`;
  if (open === 0) return `${head}; they are on Pro.`;
  if (open === n) return `${head}; ${n === 2 ? 'both are' : 'all are'} open now.`;
  return `${head}; ${numberWord(open)} of them ${open === 1 ? 'is' : 'are'} open now.`;
}

/**
 * The crawl read every page it found. When it did not, or its coverage is unknown, a sentence about
 * every page claims too much: orphans and depth are counted among the pages crawled (inbox 059).
 */
export const crawledAll = (check: Check): boolean =>
  check.coverage !== null && check.coverage.pages_crawled >= check.coverage.pages_discovered;

/** What a Technical SEO summary says of a check that read no internal link. */
const NO_LINK_READ = 'No internal link was read, so the structure was not measured.';

/** Locked Home stage: "7 orphan pages. Three fixes take it to A-." */
export function seoShortSummary(check: Check, fixes: readonly Fix[], isOpen: (f: Fix) => boolean) {
  const t = technicalSeoShown(check.technical_seo)!;
  const orphans = check.structure!.orphan_pages;
  const lead = orphans
    ? `${count(orphans)} orphan ${plural(orphans, 'page', 'pages')}.`
    : crawledAll(check)
      ? 'No orphan pages.'
      : 'No orphan pages among those crawled.';
  const next =
    t.score !== null && t.grade ? nextBandSentence(t.score, t.grade, fixes, isOpen) : null;
  return next ? `${lead} ${next.replace(/;.*$/, '.')}` : lead;
}

/** The structure word for the site-structure score. */
export function structureWord(score: number): string {
  if (score >= 70) return 'Sound structure';
  if (score >= 50) return 'Uneven structure';
  return 'Weak structure';
}

/** Locked Result: "Sound structure; seven pages nobody links to. Three fixes take it to A-; …" */
export function seoSummary(check: Check, fixes: readonly Fix[], isOpen: (f: Fix) => boolean) {
  const t = technicalSeoShown(check.technical_seo)!;
  if (!sectionMeasured(check, 'structure')) return NO_LINK_READ;
  const orphans = check.structure!.orphan_pages;
  // Orphans are counted among the pages crawled; a partial crawl says nothing of the rest (F-247).
  const linked = orphans
    ? `${numberWord(orphans)} ${plural(orphans, 'page nobody links to', 'pages nobody links to')}`
    : crawledAll(check)
      ? 'every page is linked'
      : 'every page crawled is linked';
  // A refused or withheld grade shows no structure score: the sentence says only what was counted.
  const lead =
    t.site_structure_score === null
      ? `${capitalise(linked)}.`
      : `${structureWord(t.site_structure_score)}; ${linked}.`;
  const next =
    t.score !== null && t.grade ? nextBandSentence(t.score, t.grade, fixes, isOpen) : null;
  if (next) return `${lead} ${next}`;
  // With no fix found, say that; the score's components may still sit below their best.
  return fixes.length ? lead : `${lead} No fix in this audit raises it.`;
}

/**
 * "All four scored crawlers get in and read 98% of the text or more": the share only when every one
 * was measured, and a plain statement when none was tested.
 */
/** `withShare` false: who gets in, without the share of the text they read. */
function allInSentence(scored: readonly CrawlerResult[], withShare = true): string {
  if (!scored.length) return 'No scored AI crawler was tested.';
  const shares = scored.map((c) => c.text_share);
  const one = scored.length === 1;
  const all = one
    ? 'The one scored crawler gets in'
    : `All ${numberWord(scored.length)} scored crawlers get in`;
  if (!withShare || shares.some((x) => x === null)) return `${all}.`;
  const share = percent(Math.min(...(shares as number[])));
  return `${all} and ${one ? 'reads' : 'read'} ${share}% of the text or more.`;
}

/**
 * The scored crawlers (FACTS I6): who was kept out, then, template by template, which of those that
 * got in read it thin, named as "the other three" only when it is all of them.
 */
export function aiSummary(check: Check): string {
  const scored = scoredOf(check);
  const out = keptOutClauses(scored);
  const inside = scored.filter((c) => isAllowed(c.verdict));
  // Templates read thin by the same crawlers share a clause.
  const byReaders = new Map<string, { uas: string[]; names: string[] }>();
  for (const [key, uas] of thinReaders(check, inside)) {
    const entry = byReaders.get(uas.join('\n')) ?? { uas, names: [] };
    entry.names.push(pagesOf(check, key));
    byReaders.set(uas.join('\n'), entry);
  }
  if (!out.length && !byReaders.size) return allInSentence(scored);
  const thin = [...byReaders.values()].map(({ uas, names }) => {
    const who =
      uas.length < inside.length
        ? listOf(uas)
        : out.length
          ? `the other ${numberWord(inside.length)}`
          : `all ${numberWord(inside.length)}`;
    return `${listOf(names)} ${verbFor(names, 'is', 'are')} empty to ${who}`;
  });
  return `${capitalise([...out, ...thin].join('; '))}.`;
}

/**
 * Locked Home stage: the scored crawlers kept out, then the templates they read thin; when there is
 * neither, the sentence the AI card uses for a site every scored crawler reads.
 *
 * `withThin` false (the Goal 1 switch hides `nojs`) leaves out the empty-without-JavaScript sentence.
 * When that sentence is left out and no crawler is kept out, the summary says who gets in and no
 * share of the text, since the share is the without-JavaScript figure the switch hides.
 */
export function aiShortSummary(check: Check, withThin = true): string {
  const out = keptOutClauses(scoredOf(check));
  const thin = withThin ? thinSentence(check) : null;
  if (!out.length && !thin) return allInSentence(scoredOf(check), withThin);
  return [out.length ? `${capitalise(out.join('; '))}.` : null, thin].filter(Boolean).join(' ');
}

/** What a part of the AI letter is called where the letter says what it is from. */
const LETTER_PART = {
  access: 'crawler access',
  readable: 'what a reader gets without JavaScript',
  quotable: 'the content checks',
  signals: 'AI signals',
} as const;
type LetterPart = keyof typeof LETTER_PART;
/** The parts whose name takes a plural verb. */
const PLURAL_PART: ReadonlySet<LetterPart> = new Set(['quotable', 'signals']);

/** How a part the AI letter's total is not from is labelled (owner, CTO note 061). */
export const NOT_YET_IN_THE_SCORE = 'not yet in the score';

/** The parts of the AI grade its total is not from: none for a grade from all four. */
export function partsNotInScore(ai: AiReadability): LetterPart[] {
  const from = ai.total_from;
  if (!from) return [];
  return (Object.keys(LETTER_PART) as LetterPart[]).filter((k) => !Object.hasOwn(from, k));
}

/**
 * What the AI letter is from, built from the grade's `total_from` (CTO notes 058 and 061): "From crawler
 * access, what a reader gets without JavaScript and AI signals. The content checks are not yet in the
 * score." Null for a grade from all four parts, which carries no `total_from`.
 */
export function aiLetterBasis(ai: AiReadability): string | null {
  const from = ai.total_from;
  if (!from) return null;
  const parts = (Object.keys(LETTER_PART) as LetterPart[]).filter((k) => Object.hasOwn(from, k));
  const out = partsNotInScore(ai);
  const lead = `From ${listOf(parts.map((k) => LETTER_PART[k]))}.`;
  if (!out.length) return lead;
  const verb = out.length === 1 && !PLURAL_PART.has(out[0]!) ? 'is' : 'are';
  return `${lead} ${capitalise(listOf(out.map((k) => LETTER_PART[k])))} ${verb} ${NOT_YET_IN_THE_SCORE}.`;
}

/** FACTS I4: the scored crawlers a grade needs measured. The engine's MIN_MEASURED_CRAWLERS. */
export const I4_MEASURED_CRAWLERS = 2;

/** S-610: whether six 429s in a row ended the check's crawl. */
export const isRefused = (check: Pick<Check, 'coverage'>): boolean =>
  check.coverage?.stopped?.refused === true;

/**
 * S-610: the headline of an audit the site refused. `read` is the pages read before the refusal: those
 * that answered with anything but a 429 (view/refused.ts `pagesRead`), not `coverage.pages_crawled`,
 * which counts the pages that answered 429 too.
 */
export const refusalSentence = (read: number): string =>
  `The site refused the crawl after ${count(read)} ${plural(read, 'page', 'pages')}.`;

/** Why an audit the site refused gives neither grade, however many pages it read (S-610). */
export const REFUSED_NO_GRADE =
  'The site refused the crawl, so the pages read cannot stand for the site.';

/** Why a refused crawl ended, on its job line (S-610). */
export const SITE_REFUSED = 'the site refused our requests';

/** What a site's owner can do about a refused audit (S-610). It names no cause: the audit records none. */
export const ALLOW_CRAWLER_LINE =
  'If this is your site, you can allow Crawlmouse in your firewall or traffic filter, and stop answering our crawler with HTTP 429.';

/** Why a crawl ended, where all we can say is that the site stopped it. */
export const SITE_STOPPED = 'the site stopped it';

/**
 * Why the AI letter is withheld as `too_few_pages_read`, from the check's coverage: how many pages it
 * could grade, and what the record says stopped the crawl (the site, the time budget, the page cap),
 * each cause named only when the record holds it. "The crawl was cut short (the site stopped it) after
 * four pages we can grade. The AI readability letter needs at least five, so none is given." With no
 * cause recorded it says only that the crawl did not finish; with no coverage, no count. A crawl the
 * site refused (S-610) is given no cause here, and its result does not say this sentence: it withholds
 * both grades for `REFUSED_NO_GRADE`.
 */
export function pagesReadSentence(check: Pick<Check, 'coverage'>): string {
  const floor = numberWord(MIN_GRADEABLE_PAGES);
  const c = check.coverage;
  if (!c) {
    return `The crawl did not finish before it read ${floor} pages we can grade, so the AI readability letter is not given.`;
  }
  const s = c.stopped;
  if (s?.refused) {
    const pages = c.gradeable === 0 ? 'no' : numberWord(c.gradeable);
    return `This audit read ${pages} ${plural(c.gradeable, 'page', 'pages')} we can grade. The AI readability letter needs at least ${floor}, so none is given.`;
  }
  const causes = s
    ? [
        s.site_stopped ? SITE_STOPPED : null,
        s.time_ran_out ? 'its time ran out' : null,
        s.at_cap ? `it reached its page cap of ${count(s.page_cap)}` : null,
      ].filter((x): x is string => x !== null)
    : [];
  const n = c.gradeable;
  const read =
    n === 0
      ? 'before it read any page we can grade'
      : `after ${numberWord(n)} ${plural(n, 'page', 'pages')} we can grade`;
  const lead = causes.length
    ? `The crawl was cut short (${listOf(causes)}) ${read}.`
    : `The crawl did not finish: it stopped ${read}.`;
  return `${lead} The AI readability letter needs at least ${floor}, so none is given.`;
}

/** What each unmeasured part of the AI grade is called, in a sentence about one audit. */
const MISSING_PART: Partial<Record<WithheldReason, string>> = {
  readable_unmeasured: 'the JavaScript comparison',
  quotable_unmeasured: 'a content score',
  signals_unmeasured: 'the schema.org and Content Signals checks',
};

const orList = (xs: readonly string[]) =>
  xs.length < 2
    ? (xs[0] ?? '')
    : `${xs.filter((_, i) => i < xs.length - 1).join(', ')} or ${xs.at(-1)}`;

/**
 * The withheld AI readability grade, said plainly (FACTS I4). `measured` is the contract's count
 * (`scoredCrawlersMeasured`: a scored crawler with a verdict). The engine withholds by a count of
 * its own (a crawler with pages enough that were served or blocked by a rule), so the two can part:
 * a site that challenges each crawler has four measured by the contract and none by the engine.
 * What is said therefore follows the reasons the grade names (`withheld_reasons`), of which a
 * withheld grade names at least one (CheckSchema refuses one that names none, and so does this):
 *   - where the grade names the count and the contract's count is itself under I4's two, the count
 *     of crawlers, with the edge named when a crawler met it;
 *   - where the grade names the count and the contract's count is not under two, the reason's own
 *     sentence (`AI_WAITING`), after the edge's when a crawler met it;
 *   - for a grade that does not name the count, its first reason's sentence;
 *   - before all of these, for a grade that names `too_few_pages_read`, `pagesReadSentence`, which is
 *     not counted as a reason above (with no other reason, nothing follows it but the measured parts).
 */
export function aiWithheldSummary(check: Check, measured: number): string {
  const ai = check.ai_readability!;
  if (!ai.withheld) throw new Error('Not withheld');
  if (ai.withheld_reasons.length === 0) throw new Error('A withheld grade names why');
  const scored = check.crawlers.filter((c) => c.scored).length;
  // A crawl cut short is said first, from the record; the other reasons are said as before.
  const cutShort = ai.withheld_reasons.includes('too_few_pages_read');
  const reasons = ai.withheld_reasons.filter((r) => r !== 'too_few_pages_read');
  const byCount = reasons.includes('too_few_crawlers_measured');
  const edge = meetsEdge(check);
  const few = `${measured === 0 ? 'none' : `only ${numberWord(measured)}`} of the ${numberWord(scored)} scored crawlers could be measured`;
  const counted = edge ? `${EDGE_SENTENCE}, so ${few}.` : `${capitalise(few)}.`;
  // A site's own robots.txt withholds the grade by choice: measuring more would not give it one.
  const missing = reasons.includes('blocked_by_choice')
    ? []
    : reasons.flatMap((r) => MISSING_PART[r] ?? []);
  const why = !reasons.length
    ? ''
    : !byCount
      ? missing.length && MISSING_PART[reasons[0]!]
        ? ''
        : `${AI_WAITING[reasons[0]!]}.`
      : measured < I4_MEASURED_CRAWLERS
        ? counted
        : `${edge ? `${EDGE_SENTENCE}. ` : ''}${AI_WAITING.too_few_crawlers_measured}.`;
  // Said of this audit and built from what it holds, so a minted report's copy stays true (F-012).
  const unmeasured = missing.length
    ? `This audit did not measure ${orList(missing)}, which the AI readability grade needs.`
    : '';
  const { access: accessPart, quotable, signals } = ai.components;
  // Tested is the contract's count: a scored crawler with a verdict (D-10, F-273: "at least two of
  // the four" was said when all four were tested). What Access rests on is said apart, because a
  // crawler with a verdict may not have counted: the grade stores that number only when it is one;
  // otherwise it is at least I4's two, and a stored check cannot say more.
  const from = ai.scored_from_fewer_crawlers;
  // "all four", "both", "three of the four"; with one scored crawler, "the one". None tested: the
  // access clause is left out (below), never "none of the one scored crawler".
  const testedOf =
    measured >= scored
      ? scored === 1
        ? 'the one scored crawler'
        : scored === 2
          ? 'both scored crawlers'
          : `all ${numberWord(scored)} scored crawlers`
      : `${numberWord(measured)} of the ${numberWord(scored)} scored crawlers`;
  const restsOn = from === null ? `at least ${numberWord(I4_MEASURED_CRAWLERS)}` : numberWord(from);
  const tested = [
    accessPart.score === null || measured === 0 ? null : `crawler access for ${testedOf}`,
    quotable.score === null ? null : 'content',
    signals.score === null ? null : 'AI signals',
  ].filter((x): x is string => x !== null);
  const testedSentence =
    missing.length && tested.length
      ? `It tested ${listOf(tested)}.${
          // Said only where it tells more than the tested count: not with one scored crawler, none
          // tested, a stored count over the tested one, or "at least two" of two.
          accessPart.score === null ||
          measured === 0 ||
          scored === 1 ||
          (from !== null && from > measured) ||
          (from === null && measured <= I4_MEASURED_CRAWLERS)
            ? ''
            : ` Its access score rests on ${restsOn} of those crawlers.`
        }`
      : '';
  const range = ai.access_range;
  const access = range ? `Access is somewhere between ${range.min} and ${range.max} of 40.` : '';
  const pagesRead = cutShort ? pagesReadSentence(check) : '';
  return [pagesRead, why, unmeasured, testedSentence, access].filter(Boolean).join(' ');
}

/**
 * The floors the Readable copy names (CTO note 058): the engine's READABLE_FLOOR
 * (packages/engine/src/v2/build/readable-point.ts), which readable-floor.test.ts pins this to. Kept
 * here so the view does not load the engine.
 */
export const READABLE_FLOOR_COPY = {
  min_covered_share: 0.5,
  min_measured_pages: 5,
  large_group_share: 0.2,
  large_group_min_measured: 2,
} as const;

/**
 * What Readable was measured on, from the check's `without_js.readable` (recorded only for a check at
 * the Readable-point grade version): "Readable measured on N of M pages across G of H groups.", and,
 * when a floor held, that it is shown as a range and which floor, with the record's counts: covered
 * under 50%, fewer than 5 renders, or a large section measured on one page (one clause per section the
 * record names). Null when the check records no sample.
 */
export function readableSampleSentence(check: Pick<Check, 'without_js'>): string | null {
  const r = check.without_js?.readable;
  if (!r) return null;
  const sampleLine = `Readable measured on ${count(r.measured_pages)} of ${count(r.graded_pages)} ${plural(r.graded_pages, 'page', 'pages')} across ${count(r.groups_measured)} of ${count(r.groups_total)} ${plural(r.groups_total, 'group', 'groups')}`;
  const unmeasured = r.groups_total - r.groups_measured;
  const floors = [
    ...(r.below_floor.coverage
      ? [
          `covered under ${READABLE_FLOOR_COPY.min_covered_share * 100}% (the measured groups hold ${count(r.covered_pages)} of the ${count(r.graded_pages)} ${plural(r.graded_pages, 'page', 'pages')})`,
        ]
      : []),
    ...(r.below_floor.renders
      ? [
          `fewer than ${READABLE_FLOOR_COPY.min_measured_pages} renders (${count(r.measured_pages)} ${plural(r.measured_pages, 'page', 'pages')} measured, and ${count(unmeasured)} of the ${count(r.groups_total)} ${plural(r.groups_total, 'group', 'groups')} ${plural(unmeasured, 'has', 'have')} none)`,
        ]
      : []),
    // CTO note 059: one clause per section the record names; each was measured on one page or none.
    ...(r.below_floor.large_group && r.large_groups.length === 0
      ? [
          `a large section was measured on fewer than ${READABLE_FLOOR_COPY.large_group_min_measured} pages`,
        ]
      : []),
    ...(r.below_floor.large_group
      ? r.large_groups.map(
          (g) =>
            `a large section was measured on ${g.measured === 0 ? 'no page' : g.measured === 1 ? 'one page' : `${count(g.measured)} pages`} (${g.key}: ${count(g.pages)} of the ${count(r.graded_pages)} ${plural(r.graded_pages, 'page', 'pages')})`,
        )
      : []),
  ];
  return floors.length === 0
    ? `${sampleLine}.`
    : `${sampleLine}, so it is shown as a range: ${floors.join('; ')}.`;
}
