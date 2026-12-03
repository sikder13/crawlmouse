/**
 * What the content checks read of one page's static HTML, as features that hold no page text: the
 * shape of the text after its title heading, its section headings, its JSON-LD, its byline markup and
 * how it shows specifications. Read from the page as served, without running scripts. A page served
 * for JavaScript to fill in (client_rendered) keeps its JSON-LD and byline markup; its text features
 * are empty.
 *
 * Site chrome (CHROME, less CHROME_KEPT) is set aside first, so a menu's links and headings are not
 * taken for the page's own. A <header> is kept: on article templates it holds the H1.
 */
import * as cheerio from 'cheerio';
import { looksJsRendered } from '../../analysis/js-detect.js';
import {
  ANSWER_SENTENCE_WORDS,
  AUTHOR_PATHS,
  BYLINE,
  CALL_TO_ACTION,
  CHROME,
  CHROME_BY_NAME,
  CHROME_KEPT,
  LEAD_FURNITURE,
  MIN_BLOCK_WORDS,
  OPENING_BLOCKS,
  OPENING_WORDS,
  PRODUCT_MARKUP,
  PROSE_BLOCKS,
  QUESTION_MARK,
  SPEC_IMAGE,
  SPEC_LINE,
  SPEC_LINE_BLOCKS,
} from './thresholds.js';

/** One JSON-LD node, flattened out of arrays and @graph. */
export interface JsonLdNode {
  types: string[];
  has_description: boolean;
  has_author: boolean;
  /** datePublished is present and names a four-digit year. */
  has_dated_publication: boolean;
  /**
   * The node is the page's own (rule-changes §2): it names no other page. False when the node names
   * a URL (its `url`, its `@id` or its `mainEntityOfPage`, absolute or from the root) and none of them
   * is the page's (pageAddresses). Absent on a row read before the reader recorded it.
   */
  own?: boolean;
}

/** A block of text after the H1, in document order. */
export interface Block {
  /** The element: p, li, h2, … */
  tag: string;
  words: number;
  /** Sentences in the block that are statements of ANSWER_SENTENCE_WORDS words ending in a full stop. */
  answer_sentences: number;
  /** A clause of the block ends as a question, and it is not an h2 or h3 call to action (CALL_TO_ACTION). */
  question: boolean;
}

export interface ContentFeatures {
  /**
   * Served for JavaScript to fill in: the page looks like an app shell (v1's looksJsRendered) and has
   * no H1 with text, or under MIN_BLOCK_WORDS words after it. Its text features are then empty.
   */
  client_rendered: boolean;
  /** An H1 with text exists. */
  has_h1: boolean;
  /** Words in the text blocks after the first H1 with text. */
  words_after_h1: number;
  /** Those blocks, up to and including the one that reaches OPENING_WORDS words. */
  opening: Block[];
  /**
   * After the H1, leaving out an h2 or h3 that is a link to another page or sits in a list item
   * (rule-changes §2): `count` is the section headings (an h2 or h3 followed by a prose block of
   * MIN_BLOCK_WORDS words); `questions` is every h2 or h3 left phrased as a question, section heading
   * or not.
   */
  headings: {
    count: number;
    /**
     * No check reads it since question_headings passes on `section_questions`; the label set measures
     * the old rule, which passed on it, beside the rule kept (label-set.ts VARIANTS, SPEC 17).
     */
    questions: number;
    /** Of the section headings, those phrased as a question: what question_headings passes on. */
    section_questions: number;
  };
  json_ld: JsonLdNode[];
  byline: {
    meta_author: boolean;
    published_time: boolean;
    rel_author: boolean;
    itemprop_author: boolean;
    itemprop_date: boolean;
    time_datetime: boolean;
    /**
     * A visible byline the page marks (markedByline) near the H1: in an element before it among its
     * siblings, or after it within the first OPENING_WORDS words of its blocks, outside site chrome.
     * Absent on a row read before the reader recorded it.
     */
    visible_author?: boolean;
    /** A `citation_date` or `DC.date` meta element with content, in any case. Absent on older rows. */
    meta_date?: boolean;
  };
  /**
   * What the shared does-not-apply gate reads (rule-changes §1). Absent on a row read before the
   * reader recorded it: the checks then judge the page as they did before the gate.
   */
  gate?: {
    /**
     * Nothing of the page's own was read: an H1 is marked up outside site chrome but none holds text,
     * or an H1 with text is followed by no prose block (PROSE_BLOCKS) of MIN_BLOCK_WORDS words. A page
     * with no H1 markup at all is not a shell: it is judged as a page without an H1.
     */
    shell: boolean;
    /**
     * Words in the p and blockquote blocks after the H1, leaving out those in a list item, a table
     * cell or a link to another page, and teasers: the blocks after a heading that is a link to
     * another page, up to the next heading that is not.
     */
    prose_words: number;
    /** The h2 and h3 with text after the H1. */
    headings: number;
    /** Of those, the ones that are links to another page: inside one, or all their text one. */
    linked_headings: number;
    /** Markup outside site chrome that offers the page's subject for sale (PRODUCT_MARKUP). */
    product_markup: boolean;
  };
  specs: {
    /** Tables and description lists outside site chrome. */
    structured: number;
    /** Distinct "Label: value" lines with a digit in the value. */
    label_value_lines: number;
    /** Images that look like specifications and are not links to another page. */
    spec_images: number;
  };
}

const squash = (s: string) => s.replace(/\s+/g, ' ').trim();
export const wordsIn = (s: string): number => (s ? s.split(' ').length : 0);

/** A statement of ANSWER_SENTENCE_WORDS words, ending in a full stop, a closing quote or bracket after it allowed. */
export function isAnswerSentence(sentence: string): boolean {
  const n = wordsIn(sentence);
  return (
    /\.["'”’)\]»]*$/.test(sentence) &&
    n >= ANSWER_SENTENCE_WORDS.min &&
    n <= ANSWER_SENTENCE_WORDS.max
  );
}

/** A JSON-LD type with any schema.org IRI prefix removed: `https://schema.org/Product` is `Product`. */
const typeName = (t: string) => t.replace(/^https?:\/\/schema\.org\//, '');

/** The last path segment of an image URL, percent-decoded where it decodes. */
function fileName(src: string): string {
  const last = src.split(/[?#]/)[0]!.split('/').pop() ?? '';
  try {
    return decodeURIComponent(last);
  } catch {
    return last;
  }
}

/**
 * A URL as the comparison of addresses keys it: host without `www.`, in lower case, and path decoded
 * and without a trailing slash; scheme, query and fragment ignored. Null for a value that is not an http(s) URL,
 * absolute or from the root (`/…`, `#…`), so a blank-node id such as `_:b0` names no page.
 */
function addressKey(value: unknown, base: string | undefined): string | null {
  if (typeof value !== 'string') return null;
  const v = value.trim();
  if (!/^(?:https?:\/\/|\/|#)/i.test(v)) return null;
  try {
    const u = new URL(v, base);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    let path = u.pathname.replace(/\/+$/, '');
    try {
      path = decodeURIComponent(path);
    } catch {
      // a path that does not decode is compared as written
    }
    return `${u.host.toLowerCase().replace(/^www\./, '')}${path}`;
  } catch {
    return null;
  }
}

/** The page's own addresses, as its HTML declares them: the canonical link and og:url. */
function pageAddresses($: cheerio.CheerioAPI): { base: string | undefined; keys: Set<string> } {
  const declared = [
    $('link[rel~="canonical" i]').first().attr('href'),
    $('meta[property="og:url"]').first().attr('content'),
  ].filter((u): u is string => !!u && /^https?:\/\//i.test(u.trim()));
  const base = declared[0]?.trim();
  const keys = new Set(declared.map((u) => addressKey(u, base)).filter((k): k is string => !!k));
  return { base, keys };
}

/** The URLs a node names for itself: `url`, `@id`, and `mainEntityOfPage` as a URL or a node. */
function namedAddresses(o: Record<string, unknown>, base: string | undefined): string[] {
  const values: unknown[] = [o['@id']];
  const url = o.url;
  values.push(...(Array.isArray(url) ? url : [url]));
  const main = o.mainEntityOfPage;
  if (main && typeof main === 'object') {
    const m = main as Record<string, unknown>;
    values.push(m['@id'], m.url);
  } else values.push(main);
  return values.map((v) => addressKey(v, base)).filter((k): k is string => k !== null);
}

function jsonLd($: cheerio.CheerioAPI): JsonLdNode[] {
  const nodes: JsonLdNode[] = [];
  const page = pageAddresses($);
  const visit = (n: unknown): void => {
    if (Array.isArray(n)) return n.forEach(visit);
    if (!n || typeof n !== 'object') return;
    const o = n as Record<string, unknown>;
    if (Array.isArray(o['@graph'])) (o['@graph'] as unknown[]).forEach(visit);
    visit(o.mainEntity);
    const type = o['@type'];
    const types = (Array.isArray(type) ? type : [type])
      .filter((t): t is string => typeof t === 'string')
      .map(typeName);
    if (types.length === 0) return;
    const author = o.author;
    const named = namedAddresses(o, page.base);
    const own = page.keys.size === 0 || named.length === 0 || named.some((k) => page.keys.has(k));
    nodes.push({
      types,
      has_description: typeof o.description === 'string' && o.description.trim() !== '',
      has_author:
        typeof author === 'string'
          ? author.trim() !== ''
          : Array.isArray(author)
            ? author.length > 0
            : !!author && typeof author === 'object',
      has_dated_publication: typeof o.datePublished === 'string' && /\d{4}/.test(o.datePublished),
      own,
    });
  };
  $('script[type="application/ld+json"]').each((_, s) => {
    try {
      visit(JSON.parse($(s).text()));
    } catch {
      // markup that does not parse declares nothing
    }
  });
  return nodes;
}

/** The blocks up to and including the one that reaches OPENING_WORDS words. */
function openingWindow(blocks: readonly Block[]): Block[] {
  let read = 0;
  const end = blocks.findIndex((b) => (read += b.words) >= OPENING_WORDS);
  return blocks.filter((_, i) => end === -1 || i <= end);
}

const isHeading = (b: Block) => b.tag === 'h2' || b.tag === 'h3';

/** A byline's opening, as BYLINE reads it: "By", or an "Author", "Authors" or "Author(s)" label. */
const BYLINE_OPENING = /^(?:by|By|BY)\s*|^(?:Author|AUTHOR)(?:s|S|\(s\))?\s*:?\s*/;
/** Headings: a byline is never one, whatever marks it ("By The Numbers" as a section title). */
const HEADING = 'h1, h2, h3, h4, h5, h6';
/** Elements that make a block of their own; a byline is a line, so it holds none of them. */
const BLOCK =
  'address, article, aside, blockquote, dd, details, div, dl, dt, fieldset, figcaption, figure, footer, form, h1, h2, h3, h4, h5, h6, header, hr, li, main, nav, ol, p, pre, section, table, tbody, td, tfoot, th, thead, tr, ul';
/** A month's name, written out or shortened. */
const MONTH =
  '(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\.?';
/** A calendar date written out: 3 March 2026, March 3, 2026, 2026-03-03, 3/3/26. Never a time of day. */
const WRITTEN_DATE = new RegExp(
  `(?:^|[^\\p{L}\\p{N}])(?:\\d{1,2}(?:st|nd|rd|th)?\\s+${MONTH},?\\s+\\d{4}|${MONTH}\\s+\\d{1,2}(?:st|nd|rd|th)?,?\\s+\\d{4}|\\d{4}-\\d{2}-\\d{2}|\\d{1,2}[/.]\\d{1,2}[/.]\\d{2,4})(?![\\p{L}\\p{N}])`,
  'iu',
);
/** A `datetime` that is a calendar date: YYYY-MM-DD, with or without a time after it. */
const DATETIME_DATE = /^\s*\d{4}-\d{2}-\d{2}(?:$|[T\s])/;

/**
 * Whether an element is a date the date rule would accept (CTO note 049): an itemprop datePublished, or a
 * `<time>` whose `datetime` is a calendar date, or, with no `datetime`, whose text is a written date.
 * A time of day, or a month alone, is not one.
 */
function isDate($: cheerio.CheerioAPI, el: cheerio.Element): boolean {
  const e = $(el);
  if (tokens(e.attr('itemprop')).includes('datepublished')) return true;
  if (el.tagName !== 'time') return false;
  const dt = e.attr('datetime');
  return dt !== undefined ? DATETIME_DATE.test(dt) : WRITTEN_DATE.test(squash(e.text()));
}

const tokens = (v: string | undefined) => (v ?? '').toLowerCase().split(/\s+/).filter(Boolean);

/**
 * Whether a class or id token names an author (CTO note 049), by its parts split at - and _: a part
 * `byline` or `bylines` anywhere (`byline`, `c-byline__meta`), or `author` or `authors` as the last part
 * or before `name` (`author`, `entry-author`, `author-name`). A token about authors that names none
 * (`author-notes`, `author-bio`, `author-page`) does not.
 */
function namesAuthor(token: string): boolean {
  const parts = token.split(/[-_]+/).filter(Boolean);
  return parts.some(
    (p, i) =>
      /^bylines?$/.test(p) ||
      (/^authors?$/.test(p) && (i === parts.length - 1 || /^names?$/.test(parts[i + 1]!))),
  );
}

/** Whether the element itself marks an author: rel or itemprop `author`, or a class or id token naming one. */
function marksAuthor($: cheerio.CheerioAPI, el: cheerio.Element): boolean {
  const e = $(el);
  if (tokens(e.attr('rel')).includes('author') || tokens(e.attr('itemprop')).includes('author')) {
    return true;
  }
  return [...tokens(e.attr('class')), ...tokens(e.attr('id'))].some(namesAuthor);
}

/** Whether a link's path is an author's own page: an AUTHOR_PATHS segment, then the person's segment. */
function authorPath(href: string | undefined): boolean {
  if (!href) return false;
  let path: string;
  try {
    path = new URL(href, 'https://page.invalid/').pathname;
  } catch {
    return false;
  }
  const segments = path
    .split('/')
    .filter(Boolean)
    .map((s) => s.toLowerCase());
  return segments.some(
    (s, i) => (AUTHOR_PATHS as readonly string[]).includes(s) && i < segments.length - 1,
  );
}

/**
 * Whether an element is a byline the page marks (CTO notes 048, 049). Text alone never decides it: "By
 * Appointment Only" and "By Jane Doe" have the same shape, so a line counts only when all hold:
 * - its text opens as BYLINE reads it;
 * - it is not a heading and sits in none;
 * - it is a line: it holds no element of its own block (BLOCK), so a section that opens "By March …"
 *   is not read as one;
 * - the page marks it, in one of these ways:
 *   - the line, or an ancestor up to its block parent (the nearest BLOCK holding it), marks an author
 *     (marksAuthor); the block parent only when it holds no heading, since a block around a title is
 *     a page wrapper, not a byline (`div.single-author` around the article);
 *   - the name, the text straight after the opening, is the text of an element that marks an author, or
 *     of a link to an author's page (authorPath); a link that holds the "By" too is not a name;
 *   - a date (isDate) sits in its block: the line itself when it is a block, else its block parent.
 */
export function markedByline($: cheerio.CheerioAPI, el: cheerio.Element): boolean {
  const line = $(el);
  const text = squash(line.text());
  if (!BYLINE.test(text)) return false;
  if (line.is(HEADING) || line.parents(HEADING).length > 0) return false;
  if (line.find(BLOCK).length > 0) return false;
  const scope: cheerio.Element[] = [el];
  for (let p = el.parent; p && p.type === 'tag' && p.tagName !== 'body'; p = p.parent) {
    const block = $(p).is(BLOCK);
    if (block && $(p).find(HEADING).length > 0) break;
    scope.push(p);
    if (block) break;
  }
  if (scope.some((e) => marksAuthor($, e))) return true;
  const name = text.replace(BYLINE_OPENING, '');
  const holdsName = (e: cheerio.Element) => {
    const s = squash($(e).text());
    return s !== '' && name.startsWith(s);
  };
  const inside = line.find('*').toArray();
  const named = (e: cheerio.Element) =>
    marksAuthor($, e) || ($(e).is('a[href]') && authorPath($(e).attr('href')));
  if (inside.some((e) => holdsName(e) && named(e))) return true;
  const block = line.closest(BLOCK);
  const within = block.length > 0 ? block : line;
  return [...within.toArray(), ...within.find('time, [itemprop]').toArray()].some((e) =>
    isDate($, e as cheerio.Element),
  );
}

/**
 * Removes site chrome from a parsed page: what CHROME matches, except what CHROME_KEPT keeps, and except
 * a match by name (CHROME_BY_NAME) that holds the page's first H1 with words (CTO note 044). Chrome inside
 * such a match is still set aside, and a menu, footer or aside element is set aside as before.
 */
export function setAsideChrome($: cheerio.CheerioAPI): void {
  const title = $('h1')
    .filter((_, e) => squash($(e).text()) !== '')
    .get(0);
  const holdsTitle = (el: object) =>
    title !== undefined &&
    (el === title ||
      $(title)
        .parents()
        .toArray()
        .some((p) => p === el));
  $(CHROME)
    .not(CHROME_KEPT)
    .filter((_, el) => !($(el).is(CHROME_BY_NAME) && holdsTitle(el)))
    .remove();
}

/** A link that leads off this page: an href that is not empty, a fragment of this page, or a script. */
function leadsElsewhere(href: string | undefined): boolean {
  const h = (href ?? '').trim();
  return h !== '' && !h.startsWith('#') && !/^javascript:/i.test(h);
}

/** A heading that is a link to another page: inside one, or all of its text one or more. */
function isLinkedHeading($: cheerio.CheerioAPI, el: cheerio.Element): boolean {
  const off = (_: number, a: cheerio.Element) => leadsElsewhere($(a).attr('href'));
  if ($(el).parents('a[href]').filter(off).length > 0) return true;
  const linkText = squash(
    $(el)
      .find('a[href]')
      .filter(off)
      .map((_, a) => $(a).text())
      .get()
      .join(' '),
  );
  return linkText !== '' && linkText === squash($(el).text());
}

/** What a caller may ask of readPage beyond the features: only candidates.ts asks. */
export interface ReadOptions {
  /**
   * Receives, per block read after the H1 and in the order of the blocks, whether it is furniture
   * rather than body text: inside LEAD_FURNITURE (a caption, a notice), or a dek, inside the
   * <header> that holds the H1.
   */
  furniture?: boolean[];
  /**
   * Takes as the H1 the first with text that is not the site's name or a symbol (isSiteTitle), when
   * the first is one and a later H1 is not (rule-changes §2, opens_with_subject).
   */
  pastSiteTitle?: boolean;
}

/**
 * An H1 that names the site rather than the page: no letter or digit (a symbol), the page's
 * og:site_name in any case, or a link to the site's root, as the H1's link or all of its text.
 */
function isSiteTitle($: cheerio.CheerioAPI, el: cheerio.Element, siteName: string): boolean {
  const text = squash($(el).text());
  if (!/[\p{L}\p{N}]/u.test(text)) return true;
  if (siteName !== '' && text.toLowerCase() === siteName.toLowerCase()) return true;
  const root = (_: number, a: cheerio.Element) =>
    /^(?:\/|https?:\/\/[^/?#]+\/?)$/i.test(($(a).attr('href') ?? '').trim());
  if ($(el).parents('a[href]').filter(root).length > 0) return true;
  const links = $(el).find('a[href]').filter(root);
  return (
    links.length > 0 &&
    squash(
      links
        .map((_, a) => $(a).text())
        .get()
        .join(' '),
    ) === text
  );
}

/**
 * `texts`, when given, receives the text of each block read after the H1, in the order of the blocks
 * (the opening is the first `opening.length` of them). Only candidates.ts asks for it: the features
 * themselves hold no page text.
 */
export function readPage(html: string, texts?: string[], opts: ReadOptions = {}): ContentFeatures {
  const $ = cheerio.load(html);
  const json_ld = jsonLd($);
  const served = looksJsRendered(html);
  $('script, style, noscript, template, svg').remove();
  setAsideChrome($);
  const body = $('body');
  const product_markup = $(PRODUCT_MARKUP).length > 0;
  const byline = {
    meta_author: !!$('meta[name="author"]').attr('content')?.trim(),
    published_time: !!$('meta[property="article:published_time"]').attr('content')?.trim(),
    rel_author: $('a[rel~="author"], link[rel~="author"]').length > 0,
    itemprop_author: body.find('[itemprop="author"]').length > 0,
    itemprop_date: body.find('[itemprop="datePublished"]').length > 0,
    time_datetime: body.find('time[datetime]').length > 0,
    visible_author: false,
    meta_date:
      $('meta[name="citation_date" i], meta[name="dc.date" i]').filter(
        (_, m) => !!$(m).attr('content')?.trim(),
      ).length > 0,
  };

  // A block that holds another reading block is read through the inner one, so its text counts once.
  const holders = new Set<unknown>();
  body.find([...OPENING_BLOCKS].join(',')).each((_, el) => {
    for (let p = el.parent; p && p !== body[0]; p = p.parent) holders.add(p);
  });
  const titled = body.find('h1').filter((_, e) => squash($(e).text()) !== '');
  const siteName = squash($('meta[property="og:site_name"]').attr('content') ?? '');
  const ownTitle = opts.pastSiteTitle
    ? titled.filter((_, e) => !isSiteTitle($, e, siteName)).first()
    : titled.first();
  const h1 = ownTitle.length > 0 ? ownTitle : titled.first();
  const titleHeader = h1.closest('header');
  const blocks: Block[] = [];
  let prose_words = 0;
  let headingsAfter = 0;
  // per block: an h2 or h3 that links to another page or sits in a list item, never a section heading
  const notSection: boolean[] = [];
  let linkedAfter = 0;
  const isByline = (el: cheerio.Element) => markedByline($, el);
  if (h1.length) {
    byline.visible_author = h1
      .prevAll()
      .toArray()
      .some((e) => isByline(e) || $(e).find('*').toArray().some(isByline));
    let after = false;
    // the words of the blocks read so far after the H1
    let read = 0;
    // inside a teaser: after a heading that links to another page, until a heading that does not
    let teaser = false;
    body.find('*').each((_, el) => {
      if (el === h1[0]) after = true;
      else if (after && !byline.visible_author && read < OPENING_WORDS && isByline(el)) {
        byline.visible_author = true;
      }
      if (el !== h1[0] && after && OPENING_BLOCKS.has(el.tagName) && !holders.has(el)) {
        const text = squash($(el).text());
        if (!text) return;
        let setAside = false;
        if (/^h[2-6]$/.test(el.tagName)) {
          const linked = isLinkedHeading($, el);
          teaser = linked;
          if (el.tagName === 'h2' || el.tagName === 'h3') {
            headingsAfter++;
            if (linked) linkedAfter++;
            setAside = linked || $(el).closest('li').length > 0;
          }
        } else if (
          (el.tagName === 'p' || el.tagName === 'blockquote') &&
          !teaser &&
          $(el).closest('li, td, th').length === 0 &&
          $(el)
            .parents('a[href]')
            .filter((_, a) => leadsElsewhere($(a).attr('href'))).length === 0
        ) {
          prose_words += wordsIn(text);
        }
        texts?.push(text);
        opts.furniture?.push(
          $(el).closest(LEAD_FURNITURE).length > 0 ||
            (titleHeader.length > 0 && $(el).closest('header')[0] === titleHeader[0]),
        );
        read += wordsIn(text);
        notSection.push(setAside);
        blocks.push({
          tag: el.tagName,
          words: wordsIn(text),
          answer_sentences: text.split(/(?<=[.!?؟]["'”’)\]»]*)\s+/).filter(isAnswerSentence).length,
          // A call-to-action heading is not a question heading (CALL_TO_ACTION); in prose it still is.
          question:
            QUESTION_MARK.test(text) &&
            !((el.tagName === 'h2' || el.tagName === 'h3') && CALL_TO_ACTION.test(text)),
        });
      }
    });
  }
  const words_after_h1 = blocks.reduce((n, b) => n + b.words, 0);
  const gate = {
    shell:
      h1.length === 0
        ? body.find('h1').length > 0
        : !blocks.some((b) => PROSE_BLOCKS.has(b.tag) && b.words >= MIN_BLOCK_WORDS),
    prose_words,
    headings: headingsAfter,
    linked_headings: linkedAfter,
    product_markup,
  };

  // Served for JavaScript to fill in: the page looks like an app shell and has no title and text of its own.
  if (served && (h1.length === 0 || words_after_h1 < MIN_BLOCK_WORDS)) {
    return {
      client_rendered: true,
      has_h1: false,
      words_after_h1: 0,
      opening: [],
      headings: { count: 0, questions: 0, section_questions: 0 },
      json_ld,
      byline,
      gate,
      specs: { structured: 0, label_value_lines: 0, spec_images: 0 },
    };
  }
  const counted = (b: Block, i: number) => isHeading(b) && !notSection[i];
  const headings = blocks.filter((b, i) => {
    const next = blocks[i + 1];
    return (
      counted(b, i) &&
      next !== undefined &&
      PROSE_BLOCKS.has(next.tag) &&
      next.words >= MIN_BLOCK_WORDS
    );
  });
  const lines = body
    .find(SPEC_LINE_BLOCKS)
    .map((_, e) => squash($(e).text()))
    .get();
  return {
    client_rendered: false,
    has_h1: h1.length > 0,
    words_after_h1,
    opening: openingWindow(blocks),
    headings: {
      count: headings.length,
      questions: blocks.filter((b, i) => counted(b, i) && b.question).length,
      section_questions: headings.filter((b) => b.question).length,
    },
    json_ld,
    byline,
    gate,
    specs: {
      structured: body.find('table, dl').length,
      label_value_lines: new Set(lines.filter((l) => SPEC_LINE.test(l))).size,
      spec_images: body.find('img').filter((_, img) => {
        if ($(img).closest('a[href]').length > 0) return false;
        return SPEC_IMAGE.test(`${$(img).attr('alt') ?? ''} ${fileName($(img).attr('src') ?? '')}`);
      }).length,
    },
  };
}
