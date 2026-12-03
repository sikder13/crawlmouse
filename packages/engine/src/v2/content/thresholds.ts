/**
 * What the content checks read and decide on. The spec (docs/specs/v2/17-content-and-grade.md) is
 * rendered from this module, and grade-guard.test.ts fails when it changes without expected.json.
 */

/**
 * Site chrome, set aside before a page is read: its headings and text are not the page's own. Menus,
 * footers and sidebars as elements; dialogs and hidden elements; and an element whose id, or one of
 * whose class tokens, is `sidebar`, `widget`, `widget-area`, `secondary` or `footer` in any case. The
 * tokens are matched whole (`~=`), so `content-sidebar-wrap`, which wraps an article, is not chrome.
 * A form is not chrome: it can hold a page's filters, or the whole page (rule-changes §2).
 */
export const CHROME = [
  'nav',
  'footer',
  'aside',
  'dialog',
  '[role="navigation"]',
  '[role="dialog"]',
  '[aria-hidden="true"]',
  '[hidden]',
  ...['sidebar', 'widget', 'widget-area', 'secondary', 'footer'].flatMap((t) => [
    `[id="${t}" i]`,
    `[class~="${t}" i]`,
  ]),
].join(', ');

/**
 * The part of CHROME matched by name rather than by element (rule-changes §2): dialogs, hidden elements
 * and the id or class tokens. Such a match is kept when it holds the page's first H1 with words (CTO note
 * 044): a blog engine can wrap the whole post in a `widget`, and a page can ship its article `hidden`.
 */
export const CHROME_BY_NAME = [
  'dialog',
  '[role="dialog"]',
  '[hidden]',
  ...['sidebar', 'widget', 'widget-area', 'secondary', 'footer'].flatMap((t) => [
    `[id="${t}" i]`,
    `[class~="${t}" i]`,
  ]),
].join(', ');

/**
 * Of what CHROME matches, the elements kept: an article's own <footer>, and a breadcrumb <nav> (by its
 * aria-label or a `breadcrumb` or `breadcrumbs` class token) that holds an H1.
 */
export const CHROME_KEPT = [
  'article footer',
  'nav[aria-label~="breadcrumb" i]:has(h1)',
  'nav[class~="breadcrumb" i]:has(h1)',
  'nav[class~="breadcrumbs" i]:has(h1)',
].join(', ');

/**
 * Where a block is not an opening's lead (rule-changes §2): a figure or its caption, WordPress's
 * caption text, and a notice (ARIA alert or status). A dek is found by its place, in the <header>
 * that holds the H1 (read.ts), and an epigraph by its shape (candidates.ts).
 */
export const LEAD_FURNITURE =
  'figure, figcaption, [class~="wp-caption-text" i], [role="alert"], [role="status"]';

/** The elements whose text is read after the H1, in document order. */
export const OPENING_BLOCKS: ReadonlySet<string> = new Set([
  'p',
  'li',
  'h2',
  'h3',
  'h4',
  'blockquote',
  'dd',
  'td',
]);

/**
 * Markup that offers the page's subject for sale (rule-changes §1): schema.org price, SKU or stock
 * microdata, a microdata Product or Offer item, OpenGraph product tags, or a cart button or form
 * (WooCommerce's `add-to-cart`, Shopify's `/cart/add`). Read outside site chrome, so a sidebar's
 * product widget does not make a post a product page.
 */
export const PRODUCT_MARKUP = [
  '[itemprop="price"]',
  '[itemprop="sku"]',
  '[itemprop="availability"]',
  '[itemtype$="schema.org/Product" i]',
  '[itemtype$="schema.org/Offer" i]',
  'meta[property="og:type"][content="product" i]',
  'meta[property="product:price:amount"]',
  '[name="add-to-cart"]',
  'form[action*="/cart/add"]',
].join(', ');

/** The elements whose own text may hold a "Label: value" specification line. */
export const SPEC_LINE_BLOCKS = 'p, li, dd, td, span';

/** A "Label: value" line whose value has a digit: "Kích thước: 860*10*254mm", "Alc: 13%". */
export const SPEC_LINE = /^[^:]{2,40}:\s*[^:]*\d/;

/**
 * An image whose alt text or file name names specifications. English and the languages of the label
 * set (Vietnamese "thông số", German "technische daten"); an image the matcher misses is not judged.
 */
export const SPEC_IMAGE =
  /spec(?:ification)?s?\b|size[\s_-]?(?:chart|guide)|dimension|measurement|datasheet|th[oô]ng[\s_-]?s[oố]|technische[\s_-]?daten/i;

/** direct_answer_150: the words read for an answer, after the H1. */
export const OPENING_WORDS = 150;

/** direct_answer_150 applies to a page with at least this many words after its H1. */
export const MIN_BODY_WORDS = 150;

/** A sentence that can answer: between these word counts, ending in a full stop. */
export const ANSWER_SENTENCE_WORDS = { min: 8, max: 60 } as const;

/** A block of fewer words than this is page furniture (a date, a byline, "Book now"), not an answer. */
export const MIN_BLOCK_WORDS = 5;

/** question_headings applies to a page with at least this many section headings. */
export const MIN_HEADINGS = 3;

/**
 * The elements of prose. A section heading is an h2 or h3 after the H1 whose next block is prose of at
 * least MIN_BLOCK_WORDS words: a sidebar's or a related list's heading is followed by links or by
 * other headings, not by a paragraph.
 */
export const PROSE_BLOCKS: ReadonlySet<string> = new Set(['p', 'blockquote', 'dd', 'td']);

/** A clause ends as a question: ?, Arabic ؟, full-width ？, then a space or the end. */
export const QUESTION_MARK = /[?؟？](?:\s|$)/;

/**
 * A heading that asks the reader to act rather than asks the page's subject (owner ruling 2026-11-05:
 * a call to action is not a content heading): one of these openings, matched at the start of the
 * heading's text, in any case. English only; a call to action in another language still counts as a
 * question. Written from the six call-to-action pages of the 141-page label set and the plain
 * variants of their openings; the fresh draw measures it (read.test.ts lists what it does and does
 * not match). "Why choose" alone is not an opening: on that set it heads three topic questions
 * ("Why Choose UAE for Establishing a Manufacturing Company?") as well as a business's own pitch, and
 * nothing in the heading tells them apart, so only "why choose us" is one and "Why Choose Mount?" is missed.
 */
export const CALL_TO_ACTION =
  /^(?:(?:are you )?ready (?:to|for)\b|looking for\b|why (?:choose us|wait)\b|(?:still )?(?:have|got) (?:a |any |more )?questions?\b|questions?\s*[?？]|interested in\b|need help\b|want to\b|new customer\b)/i;

/**
 * How a visible byline opens (rule-changes §2): "By" and a capitalised word ("By Jane Doe", "by Jane
 * Doe", "ByJane" where markup runs the two together), or "Author", "Authors" or "Author(s)", a colon
 * allowed, and a capitalised word. English only. The opening alone never makes a byline: the page
 * must mark the line (read.ts markedByline, CTO note 048).
 */
export const BYLINE =
  /^(?:(?:by|By|BY)\s+\p{Lu}|By(?=\p{Lu})|(?:Author|AUTHOR)(?:s|S|\(s\))?\s*:?\s*\p{Lu})/u;

/**
 * Path segments of an author's own page (CTO note 049). A link after "By" names the author when its path
 * holds one of these followed by a segment for the person (/author/jane-doe/), never the index alone:
 * - `author`, `authors`: the author archive of WordPress and most blog engines;
 * - `writer`, `writers`, `contributor`, `contributors`: news and magazine bylines;
 * - `people`, `staff`, `team`: newsroom and company staff pages;
 * - `profile`, `profiles`: publishing platforms' member profiles.
 * Left out: `by`, which is also a browse-by path (/by/category/…), and `user`, `users` and `u`, which are
 * also account paths (/user/login).
 */
export const AUTHOR_PATHS = [
  'author',
  'authors',
  'writer',
  'writers',
  'contributor',
  'contributors',
  'people',
  'staff',
  'team',
  'profile',
  'profiles',
] as const;

/** A specifications line count from which a page shows its specifications as text. */
export const MIN_SPEC_LINES = 2;

/**
 * A template's content fix is detected when at least DETECT_MIN_PAGES of its decided pages fail and
 * they are at least DETECT_SHARE of them; clear at CLEAR_SHARE or less; between the two it stays as it
 * was (hysteresis).
 */
export const TEMPLATE_RULE = { DETECT_MIN_PAGES: 2, DETECT_SHARE: 0.5, CLEAR_SHARE: 0.1 } as const;
