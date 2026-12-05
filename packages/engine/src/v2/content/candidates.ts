/**
 * Candidate content checks (Quotable, e1 note 008): rules measured against fresh labels before anyone
 * decides whether they belong in the product. Nothing in the pipeline imports this module. A candidate is
 * not a `ContentCheck` (packages/types/src/v2/enums.ts), so it cannot reach `page_results.content_failures`,
 * whose database check lists the five content checks by name. Making one a check is a contract change,
 * a migration and a worker release, after the owner rules on its measurement.
 * candidates.test.ts asserts each candidate is unscored and absent from CONTENT_CHECKS and the contract.
 */
import * as cheerio from 'cheerio';
import { doesNotApply, isProse, type PageVerdict } from './checks.js';
import { readPage, setAsideChrome, wordsIn } from './read.js';
import { MIN_BLOCK_WORDS, PROSE_BLOCKS } from './thresholds.js';

/** The levels (1 to 6) of the headings with text outside site chrome, in document order. */
export interface Outline {
  levels: number[];
}

const squash = (s: string) => s.replace(/\s+/g, ' ').trim();

/**
 * The page's heading outline as the content reader sees the page: script, style and site chrome
 * (read.ts setAsideChrome) set aside, a heading without text skipped, and an H1 without a letter or
 * a digit skipped. Null for a page served for JavaScript to fill in (readPage's `client_rendered`),
 * whose headings are not in the HTML that was read, and for a shell (readPage's `gate.shell`,
 * rule-changes §1).
 */
export function readOutline(html: string): Outline | null {
  const f = readPage(html);
  if (f.client_rendered || f.gate?.shell) return null;
  const $ = cheerio.load(html);
  $('script, style, noscript, template, svg').remove();
  setAsideChrome($);
  const levels: number[] = [];
  $('body')
    .find('h1, h2, h3, h4, h5, h6')
    .each((_, el) => {
      const text = squash($(el).text());
      const level = Number(el.tagName.toLowerCase().charAt(1));
      // an H1 counts only with words: a letter or a digit (sheet Q5, "exactly one H1 with words")
      if (text === '' || (level === 1 && !/[\p{L}\p{N}]/u.test(text))) return;
      levels.push(level);
    });
  return { levels };
}

/**
 * Heading levels in order: exactly one H1 with words, and no heading more than one level deeper than the heading
 * before it (an h2 followed by an h4 skips a level; going back up by any number does not). Applies to a
 * page with two headings or more; a page with fewer has no order to judge.
 */
export function headingOrder(outline: Outline | null): PageVerdict {
  if (outline === null) return 'unread';
  const { levels } = outline;
  if (levels.length < 2) return 'not_applicable';
  if (levels.filter((l) => l === 1).length !== 1) return 'fail';
  for (let i = 1; i < levels.length; i++) if (levels[i]! > levels[i - 1]! + 1) return 'fail';
  return 'pass';
}

/**
 * A first sentence that is a hook rather than the subject: one of these openings, at the start, in any
 * case, with ’ read as '. Read off the eleven openings the 141-page set labels as failing direct_answer
 * (e1 quotable-b.md, rule E); the fresh draw measures it.
 */
export const HOOK =
  /^(?:if you|there's|there is (?:something|a certain)|imagine|have you ever|are you|ever wondered|in today's|when it comes to|whether you|prior to|picture this|let's face it|for many|for any|every|founded by|a note on)\b/i;

/** A sentence ending as a question: ?, ؟ or ？, a closing quote or bracket after it allowed. */
const ENDS_AS_QUESTION = /[?؟？]["'”’)\]»]*$/;

/** The most words an epigraph's attribution ("— Jane Poet, a writer") may run to. */
export const ATTRIBUTION_WORDS = 10;

const OPENS_QUOTE = /^["“„«‘']/;
/** A closing quotation mark, a dash, and the attribution after it, to the end of the block. */
const QUOTE_ATTRIBUTED = /["”»’']\s*[-–—―]\s*([^"”»’']+)$/;
/** A line that opens with a dash: an attribution on a block of its own. */
const DASH_LINE = /^[-–—―]\s*\S/;

/**
 * An epigraph (rule-changes §2): a block that opens with a quotation mark and ends with its
 * attribution (a dash and at most ATTRIBUTION_WORDS words after the closing mark), or whose next
 * block is that attribution, a line opening with a dash.
 */
function isEpigraph(texts: readonly string[], i: number): boolean {
  const t = texts[i]!;
  if (!OPENS_QUOTE.test(t)) return false;
  const own = QUOTE_ATTRIBUTED.exec(t);
  if (own && wordsIn(own[1]!.trim()) <= ATTRIBUTION_WORDS) return true;
  const next = texts[i + 1];
  return next !== undefined && DASH_LINE.test(next) && wordsIn(next) <= ATTRIBUTION_WORDS + 1;
}

/**
 * The first sentence of a block: up to the first full stop, "!" or "?" (a closing quote or bracket
 * after it allowed) followed by a space, except after a dotted abbreviation of single letters
 * ("U.S.", "e.g.") and at a "?" whose next word starts in lower case (rule-changes §2).
 */
export function firstSentence(text: string): string {
  const end = /([.!?؟？])["'”’)\]»]*(\s+)/g;
  for (let m = end.exec(text); m !== null; m = end.exec(text)) {
    const left = text.slice(0, m.index + m[0].length - m[2]!.length);
    if (/(?:^|[\s(])(?:\p{L}\.){2,}$/u.test(left)) continue;
    if (m[1] !== '.' && m[1] !== '!' && /^\p{Ll}/u.test(text.slice(m.index + m[0].length)))
      continue;
    return left;
  }
  return text;
}

/** What opens_with_subject reads: whether the page is prose, and the first sentence of its lead block. */
export interface Opening {
  /**
   * A page of prose, as direct_answer_150 applies (checks.ts isProse), that the shared gate does not
   * set aside (checks.ts doesNotApply: a listing, a product page, under MIN_BODY_WORDS words of prose).
   */
  prose: boolean;
  /**
   * The first sentence (firstSentence) of the lead block: the first block of readPage's opening (the
   * blocks after the H1 up to the one that reaches OPENING_WORDS words) that is prose (PROSE_BLOCKS,
   * MIN_BLOCK_WORDS words or more), whatever its punctuation, and is not furniture (a caption, a dek,
   * a notice: readPage's `furniture`), an epigraph or an epigraph's attribution (rule-changes §2).
   * The H1 is the first that is not the site's name or a symbol, when a later one exists. Null when
   * no block is a lead.
   */
  lead: string | null;
}

/**
 * The page's opening as opens_with_subject reads it; null for a page served for JavaScript to fill in,
 * and for a shell (readPage's `gate.shell`, rule-changes §1).
 */
export function readOpening(html: string): Opening | null {
  const texts: string[] = [];
  const furniture: boolean[] = [];
  const f = readPage(html, texts, { furniture, pastSiteTitle: true });
  if (f.client_rendered || f.gate?.shell) return null;
  const prose = isProse(f) && !doesNotApply(f);
  for (const [i, block] of f.opening.entries()) {
    if (!PROSE_BLOCKS.has(block.tag) || block.words < MIN_BLOCK_WORDS || furniture[i]) continue;
    if (isEpigraph(texts, i) || (i > 0 && isEpigraph(texts, i - 1) && DASH_LINE.test(texts[i]!)))
      continue;
    return { prose, lead: firstSentence(texts[i]!) };
  }
  return { prose, lead: null };
}

/**
 * The opening goes straight to its subject: the lead block's first sentence is neither a HOOK nor a
 * question. direct_answer_150 narrowed (e1 note 017): the old rule passed any opening with one
 * answer-shaped sentence; this one asks how the opening begins. A page with no lead block fails.
 */
export function opensWithSubject(o: Opening | null): PageVerdict {
  if (o === null) return 'unread';
  if (!o.prose) return 'not_applicable';
  if (o.lead === null) return 'fail';
  const first = o.lead.replace(/’/g, "'").trim();
  return HOOK.test(first) || ENDS_AS_QUESTION.test(first) ? 'fail' : 'pass';
}

export const CANDIDATE_CHECKS = {
  heading_order: { read: readOutline, judge: headingOrder, scored: false },
  opens_with_subject: { read: readOpening, judge: opensWithSubject, scored: false },
} as const;
