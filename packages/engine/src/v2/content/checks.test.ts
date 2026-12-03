/**
 * The five checks on synthetic features: when each applies, passes and fails. The positives here are
 * synthetic; the real-page label set (labels.test.ts) has none for specs_as_text or direct_answer_150.
 */
import { describe, expect, it } from 'vitest';
import { judgePage } from './checks.js';
import type { Block, ContentFeatures, JsonLdNode } from './read.js';

const block = (tag: string, words: number, answer_sentences = 0, question = false): Block => ({
  tag,
  words,
  answer_sentences,
  question,
});
const node = (types: string[], over: Partial<JsonLdNode> = {}): JsonLdNode => ({
  types,
  has_description: false,
  has_author: false,
  has_dated_publication: false,
  ...over,
});
const NO_BYLINE = {
  meta_author: false,
  published_time: false,
  rel_author: false,
  itemprop_author: false,
  itemprop_date: false,
  time_datetime: false,
};
function features(over: Partial<ContentFeatures> = {}): ContentFeatures {
  const opening = over.opening ?? [block('p', 200, 3)];
  return {
    client_rendered: false,
    has_h1: true,
    words_after_h1: opening.reduce((n, b) => n + b.words, 0),
    opening,
    headings: { count: 0, questions: 0, section_questions: 0 },
    json_ld: [],
    byline: NO_BYLINE,
    specs: { structured: 0, label_value_lines: 0, spec_images: 0 },
    ...over,
  };
}

describe('direct_answer_150', () => {
  const judge = (f: Partial<ContentFeatures>) => judgePage(features(f)).direct_answer_150;

  it('passes on a prose block with an answer-shaped sentence in the first 150 words', () => {
    expect(judge({ opening: [block('p', 5), block('p', 200, 1)] })).toBe('pass');
  });

  it('fails when the first 150 words are lists and furniture: synthetic, a table of contents and a byline', () => {
    expect(
      judge({
        opening: [
          block('p', 4, 1),
          ...Array.from({ length: 30 }, () => block('li', 6, 1)),
          block('p', 100, 1),
        ],
      }),
    ).toBe('fail');
  });

  it('an answer that starts past the first 150 words does not count', () => {
    expect(judge({ opening: [block('p', 160), block('p', 50, 1)] })).toBe('fail');
  });

  it('does not apply without an H1, under 150 words, or on a product page', () => {
    expect(judge({ has_h1: false })).toBe('not_applicable');
    expect(judge({ opening: [block('p', 149, 1)] })).toBe('not_applicable');
    expect(judge({ json_ld: [node(['Product'])] })).toBe('not_applicable');
  });
});

describe('question_headings', () => {
  const judge = (f: Partial<ContentFeatures>) => judgePage(features(f)).question_headings;

  it('passes with a question among three or more section headings, fails with none', () => {
    expect(judge({ headings: { count: 3, questions: 1, section_questions: 1 } })).toBe('pass');
    expect(judge({ headings: { count: 3, questions: 0, section_questions: 0 } })).toBe('fail');
  });

  it('does not apply under three section headings, or off a page of prose', () => {
    expect(judge({ headings: { count: 2, questions: 0, section_questions: 0 } })).toBe(
      'not_applicable',
    );
    expect(
      judge({
        headings: { count: 5, questions: 0, section_questions: 0 },
        json_ld: [node(['Product'])],
      }),
    ).toBe('not_applicable');
    expect(
      judge({
        headings: { count: 5, questions: 0, section_questions: 0 },
        opening: [block('p', 100, 1)],
      }),
    ).toBe('not_applicable');
  });
});

describe('schema_with_description', () => {
  const judge = (json_ld: JsonLdNode[]) => judgePage(features({ json_ld })).schema_with_description;

  it("passes when a node about the page's own subject has a description", () => {
    for (const t of [
      'WebPage',
      'ItemPage',
      'BlogPosting',
      'NewsArticle',
      'Product',
      'Service',
      'TouristTrip',
      'Car',
    ]) {
      expect(judge([node([t], { has_description: true })]), t).toBe('pass');
    }
  });

  it('fails when only site-wide nodes have one: the site, the business, its navigation', () => {
    for (const t of [
      'WebSite',
      'Organization',
      'LocalBusiness',
      'ProfessionalService',
      'FinancialService',
      'SiteNavigationElement',
    ]) {
      expect(judge([node([t], { has_description: true }), node(['WebPage'])]), t).toBe('fail');
    }
  });

  it('fails without JSON-LD: the page describes nothing (owner ruling, 2026-11-05)', () => {
    expect(judge([])).toBe('fail');
  });

  it('on a page served for JavaScript to fill in, it is unread, JSON-LD or not', () => {
    for (const json_ld of [[], [node(['WebPage'], { has_description: true })]]) {
      expect(judgePage(features({ json_ld, client_rendered: true })).schema_with_description).toBe(
        'unread',
      );
    }
  });
});

describe('author_and_date', () => {
  const judge = (f: Partial<ContentFeatures>) => judgePage(features(f)).author_and_date;
  const article = (over: Partial<JsonLdNode> = {}) => [node(['BlogPosting'], over)];

  it('passes with an author and a dated publication, from JSON-LD or the page markup', () => {
    expect(judge({ json_ld: article({ has_author: true, has_dated_publication: true }) })).toBe(
      'pass',
    );
    expect(
      judge({
        json_ld: article(),
        byline: { ...NO_BYLINE, itemprop_author: true, time_datetime: true },
      }),
    ).toBe('pass');
    expect(
      judge({
        json_ld: article(),
        byline: { ...NO_BYLINE, meta_author: true, published_time: true },
      }),
    ).toBe('pass');
    expect(
      judge({
        json_ld: article({ has_dated_publication: true }),
        byline: { ...NO_BYLINE, rel_author: true },
      }),
    ).toBe('pass');
    expect(
      judge({
        json_ld: article({ has_author: true }),
        byline: { ...NO_BYLINE, itemprop_date: true },
      }),
    ).toBe('pass');
  });

  it('fails without the author or without the date', () => {
    expect(judge({ json_ld: article({ has_dated_publication: true }) })).toBe('fail');
    expect(judge({ json_ld: article({ has_author: true }) })).toBe('fail');
  });

  it('applies only to a page whose JSON-LD declares an article (og:type is not enough)', () => {
    expect(judge({ json_ld: [node(['WebPage'])] })).toBe('not_applicable');
  });
});

describe('specs_as_text', () => {
  const judge = (specs: ContentFeatures['specs']) =>
    judgePage(features({ json_ld: [node(['Product'])], specs })).specs_as_text;

  it('fails on a product page whose only specifications are an image: synthetic', () => {
    expect(judge({ structured: 0, label_value_lines: 1, spec_images: 1 })).toBe('fail');
  });

  it('passes when the specifications are also text: a table, a list of terms, or two "Label: value" lines', () => {
    expect(judge({ structured: 1, label_value_lines: 0, spec_images: 1 })).toBe('pass');
    expect(judge({ structured: 0, label_value_lines: 2, spec_images: 1 })).toBe('pass');
    expect(judge({ structured: 0, label_value_lines: 0, spec_images: 0 })).toBe('pass');
  });

  it('does not apply off a product page', () => {
    expect(
      judgePage(features({ specs: { structured: 0, label_value_lines: 0, spec_images: 3 } }))
        .specs_as_text,
    ).toBe('not_applicable');
  });
});

describe('a client-rendered page', () => {
  it('is unread for every check, never a failure of an empty shell', () => {
    const v = judgePage(
      features({ client_rendered: true, json_ld: [node(['Product', 'Article'])] }),
    );
    expect(new Set(Object.values(v))).toEqual(new Set(['unread']));
  });

  it('with full Article markup is still unread for author and date: the criteria mark a shell na, so markup alone decides nothing', () => {
    const marked = node(['Article'], { has_author: true, has_dated_publication: true });
    expect(judgePage(features({ client_rendered: true, json_ld: [marked] })).author_and_date).toBe(
      'unread',
    );
  });

  it('without the node a check needs, the check does not apply to it', () => {
    const v = judgePage(features({ client_rendered: true, json_ld: [node(['WebPage'])] }));
    expect([v.author_and_date, v.specs_as_text]).toEqual(['not_applicable', 'not_applicable']);
    expect(v.schema_with_description).toBe('unread');
  });
});

describe('the shared does-not-apply gate (rule-changes §1)', () => {
  const GATE = {
    shell: false,
    prose_words: 400,
    headings: 4,
    linked_headings: 0,
    product_markup: false,
  };
  const qh = { headings: { count: 4, questions: 1, section_questions: 1 } };
  const v = (over: Partial<ContentFeatures>, gate: Partial<typeof GATE> = {}) =>
    judgePage(features({ ...qh, ...over, gate: { ...GATE, ...gate } }));

  it('with the gate open, question_headings judges the page as before', () => {
    expect(v({}).question_headings).toBe('pass');
  });

  it('a shell is unread for question_headings, schema_with_description and author_and_date', () => {
    const marked = node(['Article'], {
      has_description: true,
      has_author: true,
      has_dated_publication: true,
    });
    const out = v({ json_ld: [marked] }, { shell: true });
    expect([out.question_headings, out.schema_with_description, out.author_and_date]).toEqual([
      'unread',
      'unread',
      'unread',
    ]);
    // without an Article-family node, author_and_date does not apply to a shell, as on a client-rendered page
    expect(v({}, { shell: true }).author_and_date).toBe('not_applicable');
  });

  it('the shell gate leaves the two checks the rule changes do not name as they were', () => {
    const product = node(['Product'], { has_description: true });
    const out = v({ json_ld: [product] }, { shell: true });
    expect(out.specs_as_text).toBe('pass');
    expect(out.direct_answer_150).toBe('not_applicable');
    expect(v({}, { shell: true }).direct_answer_150).toBe('pass');
  });

  it.each(['CollectionPage', 'ProfilePage', 'SearchResultsPage'])(
    'question_headings does not apply to a page whose JSON-LD says %s',
    (t) => {
      expect(v({ json_ld: [node([t])] }).question_headings).toBe('not_applicable');
    },
  );

  // CTO note 044: mostly linked headings make a listing only when the page also has under 150 words of
  // its own prose. Its own prose already leaves out the teasers under linked headings, so a listing is
  // the under-150-words case, and an article ending in a list of related posts is judged.
  it('an article whose h2/h3 are mostly links (related posts) is judged when it has 150 words or more of its own prose', () => {
    expect(v({}, { headings: 5, linked_headings: 3 }).question_headings).toBe('pass');
    expect(v({}, { headings: 5, linked_headings: 5, prose_words: 150 }).question_headings).toBe(
      'pass',
    );
    expect(v({}, { headings: 5, linked_headings: 5, prose_words: 149 }).question_headings).toBe(
      'not_applicable',
    );
  });

  it('question_headings does not apply to a product page without a Product node: an Offer node, or product markup', () => {
    expect(v({ json_ld: [node(['Offer'])] }).question_headings).toBe('not_applicable');
    expect(v({ json_ld: [node(['AggregateOffer'])] }).question_headings).toBe('not_applicable');
    expect(v({}, { product_markup: true }).question_headings).toBe('not_applicable');
  });

  it('question_headings does not apply under 150 words of prose, however many words the blocks hold', () => {
    expect(v({}, { prose_words: 149 }).question_headings).toBe('not_applicable');
    expect(v({}, { prose_words: 150 }).question_headings).toBe('pass');
  });

  it('a row read before the gate existed (no `gate`) is judged as before', () => {
    expect(judgePage(features(qh)).question_headings).toBe('pass');
  });
});

describe('question_headings passes on a section heading phrased as a question (rule-changes §2)', () => {
  const judge = (h: ContentFeatures['headings']) =>
    judgePage(features({ headings: h })).question_headings;

  it('a question heading that is not a section heading does not pass the page', () => {
    expect(judge({ count: 3, questions: 1, section_questions: 0 })).toBe('fail');
    expect(judge({ count: 3, questions: 1, section_questions: 1 })).toBe('pass');
  });
});

describe('schema_with_description: types and whose node it is (rule-changes §2)', () => {
  const judge = (json_ld: JsonLdNode[]) => judgePage(features({ json_ld })).schema_with_description;

  it('matches types in any case', () => {
    for (const t of ['article', 'WEBPAGE', 'blogPosting', 'product']) {
      expect(judge([node([t], { has_description: true })]), t).toBe('pass');
    }
  });

  it('counts SoftwareApplication, CreativeWork, Place and Dataset as about the page itself', () => {
    for (const t of ['SoftwareApplication', 'CreativeWork', 'Place', 'Dataset']) {
      expect(judge([node([t], { has_description: true })]), t).toBe('pass');
    }
  });

  it("a described node that names another page is not the page's own, and does not pass it", () => {
    const teaser = node(['Article'], { has_description: true, own: false });
    expect(judge([node(['WebPage']), teaser])).toBe('fail');
    expect(judge([node(['WebPage'], { has_description: true, own: true }), teaser])).toBe('pass');
  });

  it('a node read before the reader recorded whose it is (no `own`) counts as before', () => {
    expect(judge([node(['Article'], { has_description: true })])).toBe('pass');
  });
});

describe('author_and_date reads a visible byline and citation dates (rule-changes §2)', () => {
  const judge = (f: Partial<ContentFeatures>) => judgePage(features(f)).author_and_date;
  const article = (over: Partial<JsonLdNode> = {}) => [node(['Article'], over)];

  it('a visible byline is the author', () => {
    expect(
      judge({
        json_ld: article({ has_dated_publication: true }),
        byline: { ...NO_BYLINE, visible_author: true },
      }),
    ).toBe('pass');
  });

  it('citation_date or DC.date is the date', () => {
    expect(
      judge({ json_ld: article({ has_author: true }), byline: { ...NO_BYLINE, meta_date: true } }),
    ).toBe('pass');
  });

  it('a row read before the reader recorded them is judged as before', () => {
    expect(judge({ json_ld: article({ has_dated_publication: true }) })).toBe('fail');
  });
});
