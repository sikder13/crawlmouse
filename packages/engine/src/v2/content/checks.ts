/**
 * The five quotable checks (FACTS B9), each judging one page: `pass`, `fail`, `not_applicable`, or
 * `unread` when the page was served for JavaScript to fill in and what decides the check was not read
 * (rendered text comes with CC-14). A check fails a page only on what it reads there: for
 * direct_answer_150 that means few failures and passes it cannot tell from a failure (labels.test.ts).
 */
import type { Confidence, ContentCheck, FixType, RecommendationClass } from '@crawlmouse/types/v2';
import type { ContentFeatures, JsonLdNode } from './read.js';
import {
  MIN_BLOCK_WORDS,
  MIN_BODY_WORDS,
  MIN_HEADINGS,
  MIN_SPEC_LINES,
  OPENING_WORDS,
} from './thresholds.js';

export type PageVerdict = 'pass' | 'fail' | 'not_applicable' | 'unread';

/**
 * The JSON-LD types that describe the page's own subject, not the site or the business behind it,
 * matched in any case (rule-changes §2: `article` is an Article).
 */
const PAGE_SUBJECT =
  /(?:Page|Article|BlogPosting|SocialMediaPosting)$|^(?:Product|ProductModel|IndividualProduct|Service|Event|Recipe|HowTo|Course|TouristTrip|Car|Vehicle|SoftwareApplication|CreativeWork|Place|Dataset)$/i;
/** The JSON-LD types of an article. */
const ARTICLE =
  /(?:Article|BlogPosting|LiveBlogPosting|SocialMediaPosting|DiscussionForumPosting|Report)$/;
/** The JSON-LD types of a product. */
const PRODUCT = /(?:^Product|ProductModel|IndividualProduct|^Car|^Vehicle)$/;

const typed = (nodes: readonly JsonLdNode[], re: RegExp) =>
  nodes.filter((n) => n.types.some((t) => re.test(t)));

/** A page of prose: an H1 with MIN_BODY_WORDS words or more after it, and not a product page. */
export function isProse(p: ContentFeatures): boolean {
  return p.has_h1 && p.words_after_h1 >= MIN_BODY_WORDS && typed(p.json_ld, PRODUCT).length === 0;
}

/** The JSON-LD types of a page that lists other pages, or profiles one person or organisation. */
const LISTING = /^(?:CollectionPage|ProfilePage|SearchResultsPage)$/;
/** The JSON-LD types of an offer to sell: a product page without a Product node can still carry one. */
const OFFER = /^(?:Offer|AggregateOffer)$/;

/**
 * The shared does-not-apply gate (rule-changes §1) for the checks that read a page's text
 * (question_headings here, opens_with_subject in candidates.ts): true for an archive, listing or
 * profile page (CollectionPage, ProfilePage or SearchResultsPage JSON-LD); a product page without a
 * Product node (an Offer node, or product markup); and a page with under MIN_BODY_WORDS words of its own
 * prose (`gate.prose_words`, which leaves out the teasers under headings that link to other pages, so a
 * list of linked posts is this case). Mostly linked headings make a listing only under that count (CTO
 * note 044): an article ending in related posts is judged. False on a row read before the reader
 * recorded the gate.
 */
export function doesNotApply(p: ContentFeatures): boolean {
  const g = p.gate;
  if (!g) return false;
  return (
    typed(p.json_ld, LISTING).length > 0 ||
    typed(p.json_ld, OFFER).length > 0 ||
    g.product_markup ||
    g.prose_words < MIN_BODY_WORDS
  );
}

/**
 * The checks a shell (`gate.shell`) leaves unread, as a page served for JavaScript to fill in is:
 * rule-changes §1 names these three and the two candidates (candidates.ts). direct_answer_150 and
 * specs_as_text are judged as before.
 */
const SHELL_GATED: ReadonlySet<ContentCheck> = new Set([
  'question_headings',
  'schema_with_description',
  'author_and_date',
]);

/**
 * Within the first OPENING_WORDS words after the H1, a block of prose holds a statement that can be
 * quoted as an answer. List items and blocks under MIN_BLOCK_WORDS words (dates, bylines, calls to
 * action) are page furniture and do not count.
 */
function directAnswer(p: ContentFeatures): PageVerdict {
  if (!isProse(p)) return 'not_applicable';
  let read = 0;
  for (const block of p.opening) {
    if (read >= OPENING_WORDS) break;
    read += block.words;
    if (block.tag === 'li' || block.words < MIN_BLOCK_WORDS) continue;
    if (block.answer_sentences > 0) return 'pass';
  }
  return 'fail';
}

/**
 * A page of prose with MIN_HEADINGS section headings or more has a section heading phrased as a
 * question; a question heading that is not a section heading does not pass it (rule-changes §2).
 */
function questionHeadings(p: ContentFeatures): PageVerdict {
  if (!isProse(p) || doesNotApply(p) || p.headings.count < MIN_HEADINGS) return 'not_applicable';
  return p.headings.section_questions > 0 ? 'pass' : 'fail';
}

/**
 * A node about the page's own subject has a description, and it is the page's own node: one that
 * names another page (`own` false, rule-changes §2), such as a listed article's teaser, does not
 * count. A page with no JSON-LD at all fails: it describes nothing (owner ruling, 2026-11-05).
 */
function schemaWithDescription(p: ContentFeatures): PageVerdict {
  return typed(p.json_ld, PAGE_SUBJECT).some((n) => n.has_description && n.own !== false)
    ? 'pass'
    : 'fail';
}

function authorAndDate(p: ContentFeatures): PageVerdict {
  const articles = typed(p.json_ld, ARTICLE);
  if (articles.length === 0) return 'not_applicable';
  const b = p.byline;
  // the author from markup only: a visible "By …" line is not read (CTO note 050). citation_date and
  // DC.date count as the date (rule-changes §2).
  const author =
    articles.some((n) => n.has_author) || b.meta_author || b.rel_author || b.itemprop_author;
  const date =
    articles.some((n) => n.has_dated_publication) ||
    b.published_time ||
    b.itemprop_date ||
    b.time_datetime ||
    b.meta_date === true;
  return author && date ? 'pass' : 'fail';
}

function specsAsText(p: ContentFeatures): PageVerdict {
  if (typed(p.json_ld, PRODUCT).length === 0) return 'not_applicable';
  const asText = p.specs.structured > 0 || p.specs.label_value_lines >= MIN_SPEC_LINES;
  return p.specs.spec_images > 0 && !asText ? 'fail' : 'pass';
}

export interface CheckDefinition {
  judge: (p: ContentFeatures) => PageVerdict;
  /**
   * The verdict on a page served for JavaScript to fill in, from what is read without rendering
   * (JSON-LD, byline markup): `unread` where the rendered page could decide otherwise.
   */
  onShell: (p: ContentFeatures) => PageVerdict;
  /** The fix a failing template opens; null when the contract has no fix type for the check. */
  fix: Extract<
    FixType,
    | 'quotable_opening'
    | 'missing_author_date'
    | 'specs_as_images'
    | 'missing_schema_description'
    | 'no_question_headings'
  > | null;
  /** The readable key prefix of that fix's fingerprint. */
  key: string | null;
  recommendation_class: RecommendationClass;
  /**
   * How sure a fix the check opens is, set by hand: `likely` for a counted check and `inconclusive`
   * for the others (labels.test.ts pins the pairing).
   */
  confidence: Confidence;
  /**
   * The check counts in Quotable. A check counts only once it clears the bar in label-set.ts on an
   * independent, held-out label set (`counts`); the label set in fixtures/v2/content is neither, so
   * labels.test.ts fails while any check here is `scored`.
   */
  scored: boolean;
}

const unread = (): PageVerdict => 'unread';
/** Applies only if the JSON-LD says so; beyond that the rendered page decides. */
const shellIf = (type: RegExp) => (p: ContentFeatures) =>
  typed(p.json_ld, type).length === 0 ? 'not_applicable' : 'unread';

/** Each check, in the contract's order. */
export const CONTENT_CHECKS: Readonly<Record<ContentCheck, CheckDefinition>> = {
  direct_answer_150: {
    judge: directAnswer,
    onShell: unread,
    fix: 'quotable_opening',
    key: 'answer',
    recommendation_class: 'experimental',
    confidence: 'inconclusive',
    scored: false,
  },
  question_headings: {
    judge: questionHeadings,
    onShell: unread,
    fix: 'no_question_headings',
    key: 'questions',
    recommendation_class: 'experimental',
    confidence: 'inconclusive',
    scored: false,
  },
  schema_with_description: {
    judge: schemaWithDescription,
    onShell: unread,
    fix: 'missing_schema_description',
    key: 'schema',
    recommendation_class: 'documented_requirement',
    confidence: 'inconclusive',
    scored: false,
  },
  author_and_date: {
    judge: authorAndDate,
    // without an Article-family node the check does not apply; with one, a byline may be in the
    // rendered text, so the page is unread whatever its markup says
    onShell: shellIf(ARTICLE),
    fix: 'missing_author_date',
    key: 'byline',
    recommendation_class: 'best_practice',
    confidence: 'inconclusive',
    scored: false,
  },
  specs_as_text: {
    judge: specsAsText,
    onShell: shellIf(PRODUCT),
    fix: 'specs_as_images',
    key: 'spec',
    recommendation_class: 'best_practice',
    confidence: 'inconclusive',
    scored: false,
  },
};

export function judgePage(p: ContentFeatures): Record<ContentCheck, PageVerdict> {
  const out = {} as Record<ContentCheck, PageVerdict>;
  for (const [check, def] of Object.entries(CONTENT_CHECKS) as [ContentCheck, CheckDefinition][]) {
    const shell = p.client_rendered || (p.gate?.shell === true && SHELL_GATED.has(check));
    out[check] = shell ? def.onShell(p) : def.judge(p);
  }
  return out;
}
