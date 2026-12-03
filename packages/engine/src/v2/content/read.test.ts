/** readPage on small synthetic pages: what each feature is read from, and what is set aside. */
import { describe, expect, it } from 'vitest';
import { judgePage } from './checks.js';
import { AUTHOR_PATHS } from './thresholds.js';
import { readPage } from './read.js';

const page = (body: string, head = '') =>
  `<!doctype html><html><head>${head}</head><body>${body}</body></html>`;
const ld = (o: unknown) => `<script type="application/ld+json">${JSON.stringify(o)}</script>`;
const prose = (n: number, end = '.') =>
  `<p>${Array.from({ length: n }, (_, i) => `word${i}`).join(' ')}${end}</p>`;

describe('the opening', () => {
  it('is the blocks after the first H1 with text, each with its word count and answer-shaped sentences', () => {
    const f = readPage(page(`<h1></h1><h1>Title</h1>${prose(12)}<ul><li>one two three</li></ul>`));
    expect(f.has_h1).toBe(true);
    expect(f.opening).toEqual([
      { tag: 'p', words: 12, answer_sentences: 1, question: false },
      { tag: 'li', words: 3, answer_sentences: 0, question: false },
    ]);
    expect(f.words_after_h1).toBe(15);
  });

  it('a sentence counts as an answer between 8 and 60 words, ending in a full stop', () => {
    const counts = [7, 8, 60, 61].map(
      (n) => readPage(page(`<h1>T</h1>${prose(n)}`)).opening[0]!.answer_sentences,
    );
    expect(counts).toEqual([0, 1, 1, 0]);
    expect(readPage(page(`<h1>T</h1>${prose(12, '?')}`)).opening[0]!.answer_sentences).toBe(0);
  });

  it('keeps only the blocks up to the one that reaches 150 words, and counts all of them', () => {
    const f = readPage(page(`<h1>T</h1>${prose(100)}${prose(100)}${prose(100)}`));
    expect(f.opening).toHaveLength(2);
    expect(f.words_after_h1).toBe(300);
  });

  it('text in site chrome is not read: nav, footer, aside, dialog', () => {
    const f = readPage(
      page(
        `<h1>T</h1><nav>${prose(20)}</nav><aside>${prose(20)}</aside><dialog>${prose(20)}</dialog><footer>${prose(20)}</footer>`,
      ),
    );
    expect(f.words_after_h1).toBe(0);
  });

  it('an H1 inside a <header> is the page title, and the text after it is read', () => {
    expect(readPage(page(`<header><h1>Post</h1></header>${prose(10)}`)).words_after_h1).toBe(10);
  });
});

describe('section headings', () => {
  it('are h2/h3 after the H1 followed by prose; any h2/h3 question counts as a question, and those among section headings apart', () => {
    const f = readPage(
      page(
        `<h1>T</h1><h2>One</h2>${prose(6)}<h2>Recent posts</h2><ul><li>a link to another post here</li></ul><h3>Why? Because</h3>${prose(6)}<h3>FAQ?</h3><ul><li>x</li></ul>`,
      ),
    );
    expect(f.headings).toEqual({ count: 2, questions: 2, section_questions: 1 });
  });

  it('a heading followed by under five words of prose is not a section heading', () => {
    expect(readPage(page(`<h1>T</h1><h2>Short</h2>${prose(4)}`)).headings.count).toBe(0);
  });

  it('a question mark in Arabic or full width counts', () => {
    const f = readPage(page(`<h1>T</h1><h2>لماذا؟</h2>${prose(6)}<h2>なぜ？</h2>${prose(6)}`));
    expect(f.headings.questions).toBe(2);
  });
});

describe('a call-to-action heading is not a question heading (owner ruling 2026-11-05)', () => {
  const questionsIn = (heading: string, tag = 'h2') =>
    readPage(page(`<h1>T</h1>${prose(12)}<${tag}>${heading}</${tag}>${prose(12)}`)).headings;

  it.each([
    'Ready to Transform Your Look?',
    'READY FOR EASY APARTMENT MOVING IN DUBAI?',
    'Are you ready to book?',
    'Looking for a Quality Product?',
    'Why choose us?',
    'Have questions?',
    'Got any questions?',
    'Still have questions?',
    'Questions?',
    'Interested in working with us?',
    'Need help?',
    'Want to learn more?',
    'New customer?',
    'Why wait?',
    'Ready to start？',
    '  ready to see what Drupal can do for your enterprise?',
  ])('%j counts as no question, in an h2 or an h3', (heading) => {
    expect(questionsIn(heading)).toEqual({ count: 1, questions: 0, section_questions: 0 });
    expect(questionsIn(heading, 'h3').questions).toBe(0);
  });

  it.each([
    'What are you looking for in a kayak?',
    'Do I need a permit?',
    'How ready is the site for winter?',
    'What questions should you ask a builder?',
    'Is it ready to install?',
    'Why is choosing a tour so hard?',
    'What Is Industrial Packing?',
    'Haben Sie ein ähnliches Projekt?',
    'Why Choose UAE for Establishing a Manufacturing Company?',
    'Why Choose Mount?',
  ])(
    '%j still counts as a question: the words are not at the start, the heading is not English, or it is "why choose" other than "why choose us"',
    (heading) => {
      expect(questionsIn(heading)).toEqual({ count: 1, questions: 1, section_questions: 1 });
    },
  );

  it('the rule reads headings only: the same words in a paragraph are still a question', () => {
    const f = readPage(page(`<h1>T</h1><p>Ready to book?</p><h2>Ready to book?</h2>${prose(12)}`));
    expect(f.opening.map((b) => [b.tag, b.question])).toEqual([
      ['p', true],
      ['h2', false],
      ['p', false],
    ]);
  });
});

describe('JSON-LD', () => {
  it('is flattened out of arrays, nested arrays and @graph, keeping each typed node', () => {
    const f = readPage(
      page(
        ld([
          [{ '@type': 'SiteNavigationElement' }],
          {
            '@graph': [
              {
                '@type': ['Article', 'NewsArticle'],
                description: ' d ',
                author: { name: 'A' },
                datePublished: '2025-01-02',
              },
            ],
          },
        ]),
        '',
      ),
    );
    expect(f.json_ld).toEqual([
      {
        types: ['SiteNavigationElement'],
        has_description: false,
        has_author: false,
        has_dated_publication: false,
        own: true,
      },
      {
        types: ['Article', 'NewsArticle'],
        has_description: true,
        has_author: true,
        has_dated_publication: true,
        own: true,
      },
    ]);
  });

  it('an empty description or author, or a date without a year, declares nothing; markup that does not parse is skipped', () => {
    const f = readPage(
      page(
        `${ld({ '@type': 'Article', description: '  ', author: '', datePublished: 'soon' })}<script type="application/ld+json">{nope</script>`,
      ),
    );
    expect(f.json_ld).toEqual([
      {
        types: ['Article'],
        has_description: false,
        has_author: false,
        has_dated_publication: false,
        own: true,
      },
    ]);
  });
});

describe('byline markup', () => {
  it('reads meta author, article:published_time, rel=author, itemprop author and date, and time[datetime] outside chrome', () => {
    const f = readPage(
      page(
        '<a rel="author" href="/a">A</a><span itemprop="author">A</span><span itemprop="datePublished">2025</span><time datetime="2025-01-01">x</time>',
        '<meta name="author" content="A"><meta property="article:published_time" content="2025-01-01">',
      ),
    );
    const { visible_author, meta_date, ...markup } = f.byline;
    expect(Object.values(markup).every(Boolean)).toBe(true);
    expect([visible_author, meta_date]).toEqual([false, false]);
    expect(
      readPage(page('<footer><time datetime="2025-01-01">x</time></footer>')).byline.time_datetime,
    ).toBe(false);
  });
});

describe('specifications', () => {
  it('counts tables and lists of terms, "Label: value" lines with a digit, and spec images that are not links', () => {
    const f = readPage(
      page(
        '<table><tr><td>a</td></tr></table><dl><dt>x</dt></dl><p>Weight: 2 kg</p><li>Width: 30 cm</li><p>Colour: red</p>' +
          '<img alt="Size chart" src="/a.png"><img src="/th%C3%B4ng-s%E1%BB%91.jpg"><a href="/other"><img alt="Specifications"></a><img src="/%E0%A4%A.jpg" alt="photo">',
      ),
    );
    expect(f.specs).toEqual({ structured: 2, label_value_lines: 2, spec_images: 2 });
  });
});

describe('a page served for JavaScript to fill in', () => {
  it('is marked client-rendered, and only its JSON-LD and meta tags are read', () => {
    const f = readPage(
      page(
        '<div id="root"></div>',
        `${ld({ '@type': 'Product', description: 'x' })}<meta name="author" content="A">`,
      ),
    );
    expect(f.client_rendered).toBe(true);
    expect(f.json_ld).toHaveLength(1);
    expect(f.byline.meta_author).toBe(true);
    expect(f.words_after_h1).toBe(0);
  });
});

describe('round-1 review cases', () => {
  it('a block inside another reading block is read through the inner one, so its words count once', () => {
    const f = readPage(
      page(`<h1>T</h1><li>${prose(12)}</li><blockquote>${prose(10)}</blockquote>`),
    );
    expect(f.opening.map((b) => [b.tag, b.words])).toEqual([
      ['p', 12],
      ['p', 10],
    ]);
    expect(f.words_after_h1).toBe(22);
  });

  it('a page with a "requires JavaScript" notice that also serves its title and text is read', () => {
    const f = readPage(
      page(`<noscript>This site requires JavaScript.</noscript><h1>T</h1>${prose(40)}`),
    );
    expect(f.client_rendered).toBe(false);
    expect(f.words_after_h1).toBe(40);
  });

  it('the same notice with no H1, or too few words after it, is client-rendered', () => {
    const notice = '<noscript>This site requires JavaScript.</noscript>';
    expect(readPage(page(`${notice}${prose(40)}`)).client_rendered).toBe(true);
    expect(readPage(page(`${notice}<h1>T</h1><p>one two</p>`)).client_rendered).toBe(true);
  });

  it('byline microdata in site chrome is not the page byline', () => {
    const f = readPage(
      page(
        '<footer><span itemprop="author">A</span><span itemprop="datePublished">2025</span></footer>',
      ),
    );
    expect(f.byline.itemprop_author).toBe(false);
    expect(f.byline.itemprop_date).toBe(false);
  });

  it('a schema.org IRI type is read as its name, and mainEntity is visited', () => {
    const f = readPage(
      page(
        ld({
          '@type': 'https://schema.org/FAQPage',
          mainEntity: { '@type': 'http://schema.org/Question', description: 'q' },
        }),
      ),
    );
    expect(f.json_ld.map((n) => n.types)).toEqual([['Question'], ['FAQPage']]);
    expect(f.json_ld[0]!.has_description).toBe(true);
  });

  it('a sentence ending in a full stop and a closing quote or bracket is an answer, and splits from the next', () => {
    const words = Array.from({ length: 10 }, (_, i) => `w${i}`).join(' ');
    const f = readPage(page(`<h1>T</h1><p>“${words}.” ${words} (${words}.) ${words}</p>`));
    expect(f.opening[0]!.answer_sentences).toBe(2);
  });
});

describe('what the does-not-apply gate reads (rule-changes §1)', () => {
  const gateOf = (body: string, head = '') => readPage(page(body, head)).gate!;

  it('a shell: an H1 is marked up but none outside site chrome holds text, or no prose block follows the H1', () => {
    expect(gateOf(`<h1> </h1><div>${prose(40)}</div>`).shell).toBe(true);
    expect(
      gateOf('<h1>T</h1><ul><li>Share this on every network</li></ul><p>one two</p>').shell,
    ).toBe(true);
    expect(gateOf(`<h1>T</h1>${prose(5)}`).shell).toBe(false);
  });

  it('a page with no H1 markup at all is not a shell: it is judged as having no H1', () => {
    expect(gateOf(prose(40)).shell).toBe(false);
  });

  it('prose words: p and blockquote after the H1, leaving out list items, table cells, teasers and links', () => {
    const g = gateOf(
      `${prose(30)}<h1>T</h1>${prose(10)}<blockquote>${prose(7)}</blockquote>` +
        `<ul><li>${prose(20)}</li></ul><table><tr><td>${prose(20)}</td></tr></table>` +
        `<a href="/card">${prose(20)}</a>` +
        `<h2><a href="/other-post">Another post</a></h2>${prose(20)}${prose(20)}` +
        `<h2>Back to this page</h2>${prose(6)}`,
    );
    expect(g.prose_words).toBe(10 + 7 + 6);
  });

  it('h2 and h3 after the H1, and those that are links to another page: in a link, or all their text a link', () => {
    const g = gateOf(
      `<h2><a href="/before">Before the title</a></h2><h1>T</h1>` +
        `<h2><a href="/a">Post A</a></h2><a href="/b"><h3>Post B</h3></a>` +
        `<h2><a href="/c">Post</a> C</h2><h2><a href="#section">Anchor</a></h2><h3>Plain</h3><h4><a href="/d">Deep</a></h4>`,
    );
    expect([g.headings, g.linked_headings]).toEqual([5, 2]);
  });

  it('product markup: price, SKU or stock microdata, a Product or Offer item, OpenGraph product tags, a cart form or button', () => {
    for (const [body, head] of [
      ['<span itemprop="price">9.99</span>', ''],
      ['<span itemprop="sku">A-1</span>', ''],
      ['<link itemprop="availability" href="https://schema.org/InStock">', ''],
      ['<div itemscope itemtype="https://schema.org/Product"></div>', ''],
      ['<div itemscope itemtype="http://schema.org/Offer"></div>', ''],
      ['', '<meta property="og:type" content="product">'],
      ['', '<meta property="product:price:amount" content="9.99">'],
      ['<button name="add-to-cart" value="12">Add to cart</button>', ''],
    ] as const) {
      expect(gateOf(`<h1>T</h1>${prose(20)}${body}`, head).product_markup, body || head).toBe(true);
    }
    expect(
      gateOf(`<h1>T</h1>${prose(20)}`, '<meta property="og:type" content="article">')
        .product_markup,
    ).toBe(false);
    expect(
      gateOf(`<h1>T</h1>${prose(20)}<aside><span itemprop="price">9.99</span></aside>`)
        .product_markup,
    ).toBe(false);
  });

  it('a page served for JavaScript to fill in still carries the gate', () => {
    expect(readPage(page('<div id="root"></div>')).gate).toBeDefined();
  });
});

describe('question_headings: headings that are not section headings of the page (rule-changes §2)', () => {
  it('an h2 or h3 that is a link to another page, or that sits in a list item, is not counted at all', () => {
    const f = readPage(
      page(
        `<h1>T</h1><h2><a href="/other">Linked post?</a></h2>${prose(6)}` +
          `<a href="/card"><h3>Card title?</h3></a>${prose(6)}` +
          `<ul><li><h3>Up next?</h3>${prose(6)}</li></ul>` +
          `<h2><a href="#why">Why this?</a></h2>${prose(6)}<h2>Own section</h2>${prose(6)}`,
      ),
    );
    expect(f.headings).toEqual({ count: 2, questions: 1, section_questions: 1 });
  });
});

describe('site chrome (rule-changes §2)', () => {
  const wordsOf = (body: string) => readPage(page(body)).words_after_h1;

  it('dialogs, hidden elements and whole id or class tokens sidebar, widget, widget-area, secondary, footer are set aside, in any case', () => {
    const aside = [
      `<dialog>${prose(20)}</dialog>`,
      `<div role="dialog">${prose(20)}</div>`,
      `<div hidden>${prose(20)}</div>`,
      `<div id="sidebar">${prose(20)}</div>`,
      `<div id="Secondary">${prose(20)}</div>`,
      `<div class="col sideBar">${prose(20)}</div>`,
      `<section class="widget">${prose(20)}</section>`,
      `<div class="widget-area x">${prose(20)}</div>`,
      `<div class="site footer">${prose(20)}</div>`,
    ];
    for (const a of aside) expect(wordsOf(`<h1>T</h1>${prose(10)}${a}`), a).toBe(10);
  });

  it('a token is matched whole, never as part of a longer class or id', () => {
    for (const kept of [
      '<div class="content-sidebar-wrap">',
      '<div class="widgets-wrap">',
      '<div id="footer-cta">',
      '<div class="secondary-text">',
    ]) {
      expect(wordsOf(`<h1>T</h1>${kept}${prose(10)}</div>`), kept).toBe(10);
    }
  });

  it("an article's own <footer>, a form and a breadcrumb <nav> that holds the H1 are kept", () => {
    expect(
      wordsOf(
        `<article><h1>T</h1>${prose(10)}<footer>${prose(7)}</footer></article><footer>${prose(20)}</footer>`,
      ),
    ).toBe(17);
    expect(wordsOf(`<h1>T</h1><form>${prose(10)}</form>`)).toBe(10);
    for (const nav of [
      '<nav aria-label="Breadcrumb">',
      '<nav class="breadcrumbs">',
      '<nav class="x breadcrumb">',
    ]) {
      const f = readPage(
        page(`${nav}<ol><li>Home</li><li><h1>Title</h1></li></ol></nav>${prose(10)}`),
      );
      expect([f.has_h1, f.words_after_h1], nav).toEqual([true, 10]);
    }
  });

  it("a match by name (a hidden element, a dialog, a class or id token) that holds the page's first H1 with words is kept, its other chrome still set aside (CTO note 044)", () => {
    const blog = readPage(
      page(
        `<div class="widget Blog"><h1>Post</h1>${prose(10)}<div class="widget">${prose(20)}</div></div><div class="sidebar">${prose(5)}</div>`,
      ),
    );
    expect([blog.has_h1, blog.words_after_h1]).toEqual([true, 10]);
    for (const open of [
      '<div hidden>',
      '<div id="secondary">',
      '<div class="x footer">',
      '<dialog>',
    ]) {
      const close = open === '<dialog>' ? '</dialog>' : '</div>';
      const f = readPage(page(`${open}<h1>Post</h1>${prose(10)}${close}`));
      expect([f.has_h1, f.words_after_h1], open).toEqual([true, 10]);
    }
    // an H1 without words keeps nothing: the widget around it is set aside, and the page's titled H1 is read
    expect(
      readPage(page(`<div class="widget"><h1> </h1>${prose(10)}</div><h1>T</h1>${prose(3)}`))
        .words_after_h1,
    ).toBe(3);
  });

  it('a <nav> that holds an H1 and is not a breadcrumb, such as a logo in the menu, stays chrome', () => {
    expect(readPage(page(`<nav><h1>Site</h1></nav>${prose(10)}`)).has_h1).toBe(false);
    expect(
      readPage(page(`<nav class="breadcrumbs"><ol><li>Home</li></ol></nav><h1>T</h1>${prose(10)}`))
        .words_after_h1,
    ).toBe(10);
  });
});

describe("a JSON-LD node is the page's own unless it names another page (rule-changes §2)", () => {
  const ownOf = (
    nodes: unknown[],
    head = '<link rel="canonical" href="https://www.a.test/post/">',
  ) => readPage(page('', `${head}${nodes.map(ld).join('')}`)).json_ld.map((n) => n.own);

  it('by url, @id or mainEntityOfPage, against the canonical URL, relative or absolute, ignoring scheme, www, query, fragment and a trailing slash', () => {
    expect(
      ownOf([
        { '@type': 'Article', url: '/post/' },
        { '@type': 'Article', url: 'http://a.test/post?x=1' },
        { '@type': 'Article', '@id': 'https://www.a.test/post/#article' },
        { '@type': 'Article', '@id': '#article' },
        { '@type': 'Article', mainEntityOfPage: { '@id': 'https://a.test/post' } },
        { '@type': 'Article', url: '/other-post/' },
        { '@type': 'Article', url: 'https://b.test/post/' },
        { '@type': 'WebPage', mainEntityOfPage: 'https://a.test/elsewhere' },
      ]),
    ).toEqual([true, true, true, true, true, false, false, false]);
  });

  it('a path compares decoded: Unicode, upper- or lower-case percent-encoding name the same page', () => {
    expect(
      ownOf(
        [
          { '@type': 'Product', url: 'https://a.test/product/%d8%a2%da%86/' },
          { '@type': 'Product', url: 'https://a.test/product/%D8%A2%DA%86' },
          { '@type': 'Product', url: 'https://a.test/product/%d8%a2' },
        ],
        '<link rel="canonical" href="https://a.test/product/آچ/">',
      ),
    ).toEqual([true, true, false]);
  });

  it('a node that names the page in any of its URLs is its own, and one that names no URL is too', () => {
    expect(
      ownOf([
        { '@type': 'Article', url: '/other/', mainEntityOfPage: 'https://a.test/post/' },
        { '@type': 'Article', headline: 'h' },
        { '@type': 'Article', '@id': '_:b0' },
      ]),
    ).toEqual([true, true, true]);
  });

  it('og:url names the page too; with neither it and no canonical, no node names another page', () => {
    expect(
      ownOf(
        [{ '@type': 'Article', url: 'https://c.test/x' }],
        '<meta property="og:url" content="https://c.test/x/">',
      ),
    ).toEqual([true]);
    expect(ownOf([{ '@type': 'Article', url: 'https://c.test/y' }], '')).toEqual([true]);
  });
});

describe('a visible byline and citation dates (rule-changes §2)', () => {
  const author = (body: string) => readPage(page(body)).byline.visible_author;

  // CTO note 048, after three Q1 gates on #273 (qa/gate/273.md): from text alone "By Appointment Only"
  // and "By Jane Doe" have the same shape, so no text counts as a byline on its own. These are Q1's
  // probe lines, sentences, title-case phrases and real names alike: as plain text, every one refuses.
  const PLAIN = [
    // Q1's first 16
    'By March the river had risen past the old mill wall.',
    'By Monday, the bridge was closed to traffic for repairs.',
    'By Christmas, the shops along the river were empty.',
    'By Halloween, most of the leaves had fallen.',
    'By Ramadan the city had changed its hours.',
    'By Sunset, the tide had turned.',
    "By Google's own estimate, half of searches end without a click.",
    'By Law, every tenant must be told in writing.',
    'By Jane Doe',
    'By J. Smith',
    'By Jane Doe and Sam Lee',
    'By Jane Doe | 3 min read',
    'By Jane Doe, staff writer',
    'By Maria de la Cruz',
    'By Reuters',
    'Author: Sam Lee',
    // Q1's 33
    'By Appointment Only',
    'BY APPOINTMENT ONLY',
    'By Appointment',
    'By Invitation Only',
    'By Request',
    'By Car',
    'By Train',
    'By Bus',
    'By Car (20 min)',
    'By Bike — 15 minutes',
    'By The Numbers',
    'BY THE NUMBERS',
    'By Design',
    'By Land, Sea and Air',
    'By Hand',
    'By Friday.',
    'By Noon.',
    'By Christmas.',
    'By Default',
    'By Email',
    'By Region',
    'By Category',
    'By Price',
    'By Day, By Night',
    'By Season, 2026.',
    'By Air:',
    'By the numbers',
    'By Popular Demand: the return of the mug',
    'Made By Hand',
    'By Order of the Board',
    'By Kelly Blue Book estimates, prices rose sharply.',
    'By Mail or In Person',
    'By Phone: 555 0100.',
    // Q1's real bylines, unmarked
    'By Jean-Luc Picard',
    'BY JANE DOE',
    'By José Martínez García',
    'By Nguyễn Văn An',
    'By A. B. Clarke',
    'By Jane Doe · 4 min read',
    'By Jane Doe (Reuters)',
    'By Jane Doe, Senior Editor',
    'by jane doe',
  ];

  it.each(PLAIN)('plain text is not a byline: %s', (line) => {
    expect(author(`<h1>T</h1><p>${line}</p>${prose(30)}`)).toBe(false);
    expect(author(`<p>${line}</p><h1>T</h1>${prose(30)}`)).toBe(false);
  });

  // One case per mark, each accepted by that mark alone.
  it.each([
    ['a class token byline', '<p class="byline">By Jane Doe</p>'],
    [
      'a class token author, as a part of a hyphenated token',
      '<p class="entry-author">By Jane Doe</p>',
    ],
    ['an id token', '<p id="post-byline">By Jane Doe</p>'],
    [
      'an ancestor with a class token, BEM-style',
      '<div class="c-byline__meta"><span>By Jane Doe</span></div>',
    ],
    [
      'an ancestor with itemprop=author',
      '<div itemprop="author" itemscope><p>By Jane Doe</p></div>',
    ],
    ['a name inside rel=author', '<p>By <a rel="author">Jane Doe</a></p>'],
    [
      'a name inside an element marked author',
      '<p>By <span class="author vcard">Jane Doe</span></p>',
    ],
    ['a name that is a link', '<p>By <a href="/people/jane">Jane Doe</a></p>'],
    [
      'a name that is a link, run together with By',
      '<div>By<span><a href="/author/jane-doe">Jane Doe</a></span></div>',
    ],
    ['a <time> in the same block', '<p>By Jane Doe · <time>3 March 2026</time></p>'],
    [
      'a <time> in the block holding the line',
      '<div><span>By Jane Doe</span> <time datetime="2026-03-03">3 March</time></div>',
    ],
    [
      'a <time> earlier in the paragraph holding the line',
      '<p><time>3 March 2026</time> · <span>By Jane Doe</span></p>',
    ],
    [
      'a datePublished in the same block',
      '<p>By Jane Doe <span itemprop="datePublished">3 March 2026</span></p>',
    ],
    ['a class token author-name', '<p class="author-name">By Jane Doe</p>'],
    [
      'a link with itemprop=url inside an itemprop=author scope',
      '<p>By <span itemprop="author" itemscope><a itemprop="url" href="/x">Jane Doe</a></span></p>',
    ],
    [
      'a <time> whose datetime is a date and a time',
      '<p>By Jane Doe <time datetime="2026-03-03T09:00">3 March, 9:00</time></p>',
    ],
    ['an Author: label, marked', '<span class="author">Authors: Ann Lee and Bo Chan</span>'],
  ])('a marked byline names the author: %s', (_, line) => {
    expect(author(`<h1>T</h1>${line}${prose(30)}`)).toBe(true);
  });

  it('a marked byline beside the H1, before it, names the author', () => {
    expect(author(`<div><span class="byline">by Jane Doe</span><h1>T</h1></div>${prose(30)}`)).toBe(
      true,
    );
  });

  it.each([
    ['a heading with a class byline', '<h2 class="byline">By Jane Doe</h2>'],
    ['a marked line inside a heading', '<h3><span class="byline">By Jane Doe</span></h3>'],
    ['a heading whose name is a link', '<h2>By <a href="/people/jane">Jane Doe</a></h2>'],
    ['a heading holding a <time>', '<h4>By Car <time>3 March</time></h4>'],
    ['a link that holds the "By" too', '<ul><li><a href="/shop/by-car">By Car</a></li></ul>'],
    ['a <time> in another block', '<p>By Car</p><p><time>3 March 2026</time></p>'],
    ['a token that only contains the word', '<div class="authority"><p>By Car</p></div>'],
    ['a token part that is not the word', '<p class="coauthors-note">By Car</p>'],
    [
      'a block holding other blocks is not a line',
      '<div><p>By March the river had risen.</p><p>Since <time>3 March</time> <a href="/x">More</a></p></div>',
    ],
    ['a mark on a word that is not the name', '<p>By Car <span class="author">x</span></p>'],
    ['a link on a word that is not the name', '<p>By Car to <a href="/x">Leeds</a></p>'],
  ])('not a byline: %s', (_, line) => {
    expect(author(`<h1>T</h1>${line}${prose(30)}`)).toBe(false);
  });

  it('a mark on the body is not one on the line: an author archive classes its body author', () => {
    const html = `<!doctype html><html><body class="archive author author-jane"><h1>T</h1><p>By Car</p>${prose(30)}</body></html>`;
    expect(readPage(html).byline.visible_author).toBe(false);
  });

  it.each([
    `<h1>T</h1>${prose(160)}<p class="byline">By Jane Doe</p>`,
    `<p class="byline">By Jane Doe</p><div><h1>T</h1></div>${prose(30)}`,
    `<h1>T</h1><footer class="byline">By Jane Doe</footer>${prose(30)}`,
  ])('not a byline: past the opening, away from the H1, or in chrome: %s', (body) => {
    expect(author(body)).toBe(false);
  });

  // Q1's end-to-end pages: an Article with a publication date and no author anywhere.
  it.each([
    '',
    '<h2>By Car</h2>',
    '<p>By Appointment Only</p>',
    '<h2>By The Numbers</h2>',
    '<h2 class="byline">By Car</h2>',
  ])('author_and_date fails on an article with no author: %s', (line) => {
    const head = ld({ '@type': 'Article', headline: 'T', datePublished: '2026-03-03' });
    const f = readPage(page(`<h1>T</h1>${line}${prose(200)}`, head));
    expect(judgePage(f).author_and_date).toBe('fail');
  });

  // CTO note 049: a link counts as the author's when its path is an author's page: one of these segments,
  // then the person's own segment.
  it('the author paths are these, and no others', () => {
    expect([...AUTHOR_PATHS]).toEqual([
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
    ]);
  });

  it.each(AUTHOR_PATHS)('a link to /%s/<person> is an author link', (seg) => {
    expect(
      author(
        `<h1>T</h1><p>By <a href="https://a.test/${seg}/jane-doe/">Jane Doe</a></p>${prose(30)}`,
      ),
    ).toBe(true);
    expect(
      author(
        `<h1>T</h1><p>By <a href="/${seg.toUpperCase()}/jane-doe">Jane Doe</a></p>${prose(30)}`,
      ),
    ).toBe(true);
  });

  it.each([
    ['an index with no person after it', '<p>By <a href="/people/">Our People</a></p>'],
    ['a browse-by path', '<p>By <a href="/by/category">Category</a></p>'],
    ['an author segment only in the query', '<p>By <a href="/shop?author=1">Category</a></p>'],
    ['an author segment as part of a word', '<p>By <a href="/coauthors/acme">Acme</a></p>'],
    ['a <time> whose text is a time of day', '<p>By Car <time>9:00</time></p>'],
    ['a <time> whose datetime is a month', '<p>By Car <time datetime="2026-03">March</time></p>'],
    ['a token about authors, not naming one', '<div class="author-bio"><p>By Car</p></div>'],
    ['a mark two blocks up', '<div class="byline"><section><p>By Car</p></section></div>'],
    [
      'a marked block that holds a heading',
      '<div class="byline"><h2>Our writers</h2><p>By Car</p></div>',
    ],
  ])('not an author mark: %s', (_, line) => {
    expect(author(`<h1>T</h1>${line}${prose(30)}`)).toBe(false);
  });

  // Q1's 16 pages on 8062c3bc8 (qa/gate/273.md, 05:31): an Article with a publication date and no
  // author anywhere, but in the line after the H1.
  const article = (body: string) =>
    judgePage(
      readPage(page(body, ld({ '@type': 'Article', headline: 'T', datePublished: '2026-03-03' }))),
    ).author_and_date;
  const after = (line: string, wrap = '') =>
    wrap
      ? `<${wrap}><h1>T</h1>${line}${prose(200)}</${wrap.split(' ')[0]}>`
      : `<h1>T</h1>${line}${prose(200)}`;
  it.each([
    ['<p>By <a href="/book">Appointment Only</a></p>', ''],
    ['<p>By <a href="/book">Appointment</a> only, call ahead.</p>', ''],
    ['<ul><li>By <a href="/shop?c=1">Category</a></li></ul>', ''],
    ['<p>By Car: 20 minutes, open from <time datetime="09:00">9:00</time></p>', ''],
    ['<div class="author-notes"><p>By Appointment Only</p></div>', ''],
    ['<p>By Appointment Only</p>', 'main class="author-page"'],
    ['<p>By Car</p>', 'div class="single-author"'],
    ['<p>By <a href="/brands/acme">Acme</a></p>', ''],
    ['<p>By Appointment Only</p>', ''],
    ['<h2>By Car</h2>', ''],
    ['<div class="post-meta"><p>By Car</p></div>', ''],
    ['<p>By Jane Doe</p>', ''],
  ])('Q1: no author is asserted: %s %s', (line, wrap) => {
    expect(article(after(line, wrap))).toBe('fail');
  });
  it.each([
    '<p class="byline">By Jane Doe</p>',
    '<p>By <a rel="author" href="/x">Jane Doe</a></p>',
    '<p>By <span class="author vcard">Jane Doe</span></p>',
    '<p>By Jane Doe · <time datetime="2026-01-02">2 January 2026</time></p>',
  ])('Q1: a marked byline names the author: %s', (line) => {
    expect(article(after(line))).toBe('pass');
  });

  it('author_and_date passes on the same article with a marked byline', () => {
    const head = ld({ '@type': 'Article', headline: 'T', datePublished: '2026-03-03' });
    const f = readPage(page(`<h1>T</h1><p class="byline">By Jane Doe</p>${prose(200)}`, head));
    expect(judgePage(f).author_and_date).toBe('pass');
  });
  it('citation_date and DC.date name the publication date, in any case', () => {
    for (const head of [
      '<meta name="citation_date" content="2019">',
      '<meta name="DC.date" content="2019-04-01">',
      '<meta name="dc.Date" content="2019">',
    ]) {
      expect(readPage(page(`<h1>T</h1>${prose(30)}`, head)).byline.meta_date, head).toBe(true);
    }
    expect(
      readPage(page(`<h1>T</h1>${prose(30)}`, '<meta name="DC.date" content=" ">')).byline
        .meta_date,
    ).toBe(false);
  });
});
