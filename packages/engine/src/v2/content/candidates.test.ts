/** The candidate checks: measured for Quotable, run by nothing in the pipeline, never scored. */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ContentCheckSchema } from '@crawlmouse/types/v2';
import {
  CANDIDATE_CHECKS,
  headingOrder,
  opensWithSubject,
  readOpening,
  readOutline,
} from './candidates.js';
import { CONTENT_CHECKS } from './checks.js';

const page = (body: string) => `<!doctype html><html><head></head><body>${body}</body></html>`;
const prose = `<p>${Array.from({ length: 40 }, (_, i) => `word${i}`).join(' ')}.</p>`;
const verdict = (body: string) => headingOrder(readOutline(page(body)));

/**
 * A module specifier ending in `/candidates` (with `.js`, `.ts`, `.mjs` or `.cjs`, or none) loaded by
 * `from`, a bare or dynamic `import`, or `require`.
 */
const importsCandidates = (source: string): boolean =>
  /(?:\bfrom|\bimport|\brequire)\s*\(?\s*['"`][^'"`]*\/candidates(?:\.[cm]?[jt]s)?['"`]/.test(
    source,
  );

describe('heading_order: one H1, and no heading steps down more than one level', () => {
  it('reads the levels of the headings with text, outside site chrome, in document order', () => {
    expect(
      readOutline(
        page(
          `<nav><h4>Menu</h4></nav><h1>T</h1>${prose}<h2>A</h2><h3></h3><div><h3>B</h3></div>` +
            `<aside><h5>Related</h5></aside><footer><h6>Links</h6></footer><h2 aria-hidden="true">x</h2>`,
        ),
      ),
    ).toEqual({ levels: [1, 2, 3] });
  });

  it.each([
    ['h1 h2 h3 h2', `<h1>T</h1>${prose}<h2>A</h2><h3>B</h3><h2>C</h2>`],
    ['h1 h2 h3 h4 then back to h2', `<h1>T</h1>${prose}<h2>A</h2><h3>B</h3><h4>C</h4><h2>D</h2>`],
    [
      'a heading before the H1 that is not deeper than one step',
      `<h2>Offer</h2><h1>T</h1>${prose}<h2>A</h2>`,
    ],
    ['upper-case tags and attributes', `<H1 class="x">T</H1>${prose}<H2 id="a">A</H2><H3>B</H3>`],
    [
      'chrome holds the skipped level',
      `<h1>T</h1>${prose}<h2>A</h2><footer><h4>Contact</h4></footer><h3>B</h3>`,
    ],
  ])('passes: %s', (_, body) => {
    expect(verdict(body)).toBe('pass');
  });

  it.each([
    ['h1 then h3', `<h1>T</h1>${prose}<h3>A</h3><h3>B</h3>`],
    ['h2 then h4', `<h1>T</h1>${prose}<h2>A</h2><h4>B</h4>`],
    ['a skip deep in the page', `<h1>T</h1>${prose}<h2>A</h2><h3>B</h3><h2>C</h2><h4>D</h4>`],
    ['two H1s', `<h1>T</h1>${prose}<h2>A</h2><h1>U</h1><h2>B</h2>`],
    ['no H1', `<h2>A</h2><h3>B</h3>`],
    ['upper-case tags with a skip', `<H1>T</H1>${prose}<H4>A</H4>`],
  ])('fails: %s', (_, body) => {
    expect(verdict(body)).toBe('fail');
  });

  it('does not apply to a page with fewer than two headings: there is no order to judge', () => {
    expect(verdict(`<h1>T</h1>${prose}`)).toBe('not_applicable');
    expect(verdict(prose)).toBe('not_applicable');
    expect(verdict(`<h1>T</h1>${prose}<footer><h3>x</h3></footer>`)).toBe('not_applicable');
  });

  it('a page served for JavaScript to fill in is unread, as the content checks read it', () => {
    const shell = `<div id="root"></div><script src="/app.js"></script>`;
    expect(readOutline(page(shell))).toBeNull();
    expect(headingOrder(null)).toBe('unread');
  });
});

describe('opens_with_subject: the opening goes straight to its subject, not a hook (direct_answer narrowed, e1 note 017)', () => {
  /** 160 words in one sentence: body text with no answer-shaped sentence in it. */
  const filler = `<p>${Array.from({ length: 160 }, (_, i) => `w${i}`).join(' ')}.</p>`;
  const opening = (body: string, head = '') =>
    opensWithSubject(
      readOpening(
        `<!doctype html><html><head>${head}</head><body><h1>Green tea</h1>${body}${filler}</body></html>`,
      ),
    );
  const lead = (sentence: string) =>
    opening(`<p>${sentence} Green tea is brewed from the unoxidised leaves of the tea plant.</p>`);

  it('passes an opening whose first sentence states the subject', () => {
    expect(opening('<p>Green tea has about 28 mg of caffeine in a cup of eight ounces.</p>')).toBe(
      'pass',
    );
  });

  it.each([
    'If you run quality at a medical device maker, you know the pitch already.',
    'If you’re dealing with stubborn pigmentation, these are the treatments that work.',
    "If you've ever dreamed of flying, the journey begins with the right school.",
    'IF YOU RUN A CLINIC, YOU KNOW HOW HARD IT IS TO FIND GOOD STAFF.',
    'There’s a certain thrill that comes with watching an aircraft take off at dawn.',
    "There's something captivating about aviation that pulls people into flying.",
    'There is something about the harbour at dawn that stays with every visitor.',
    'Imagine waking up to a view of the harbour from your own balcony each day.',
    'Have you ever wondered how pilots train for landings in a strong crosswind.',
    'Are you ready to start your career in the skies with a school like ours.',
    'Ever wondered why the migrating birds leave the spit before the winter comes.',
    'In today’s market, every seller needs a website that does the selling for them.',
    'When it comes to packing heavy goods, ordinary methods are simply not enough.',
    'Whether you are moving across town or abroad, planning ahead saves you money.',
    'Prior to human settlement, there were no mammals in New Zealand except bats.',
    'Picture this: a quiet beach, a cold drink and nobody else for miles around.',
    'Let’s face it, nobody enjoys filing their own taxes at the end of the year.',
    'For many people, the moment the wheels leave the ground is unforgettable.',
    'For any international professional, a move abroad is an exciting prospect.',
    'Every stop on our city tour is chosen because it tells you something real.',
    'Founded by two designers, the brand sells premium personal care products online.',
    'A note on where this comes from: I spent years building regulated software.',
  ])('fails a hook: %j', (sentence) => {
    expect(lead(sentence)).toBe('fail');
  });

  it('fails when the lead block opens with a question, though a later sentence of it answers', () => {
    expect(lead('What is green tea, and why do so many people drink it every day?')).toBe('fail');
    expect(lead('Why drink green tea？')).toBe('fail');
  });

  it.each([
    'Green tea is what you drink if you want less caffeine than coffee gives you.',
    'Everyday brewing of green tea needs water below the boil, about 80 degrees.',
    'Green tea, for many people, is the first tea they learn to brew at home.',
  ])('passes when the hook words are not at the start: %j', (sentence) => {
    expect(lead(sentence)).toBe('pass');
  });

  it('the lead is the first prose block of five words or more: dates, list items and headings are passed over', () => {
    const before =
      '<p>22 Aug 2023</p><ul><li>If you want the short version, read the last section first.</li></ul><h2>There is more below than you think.</h2>';
    expect(
      opening(`${before}<p>Green tea has about 28 mg of caffeine in a cup of eight ounces.</p>`),
    ).toBe('pass');
    expect(
      opening(`${before}<p>If you drink green tea, it has about 28 mg of caffeine a cup.</p>`),
    ).toBe('fail');
  });

  it('fails when no prose block of five words comes within the first 150 words', () => {
    const items = `<ul>${'<li>One more item on this long list of useful things.</li>'.repeat(16)}</ul>`;
    expect(
      opening(`<p>Book now</p>${items}<p>Green tea has about 28 mg of caffeine in a cup.</p>`),
    ).toBe('fail');
  });

  it('applies to a page of prose only, as direct_answer_150 does; a client-rendered page is unread', () => {
    const doc = (body: string, head = '') =>
      `<!doctype html><html><head>${head}</head><body>${body}</body></html>`;
    const subject = '<p>Green tea has about 28 mg of caffeine in a cup of eight ounces.</p>';
    expect(opensWithSubject(readOpening(doc(`${subject}${filler}`)))).toBe('not_applicable');
    expect(opensWithSubject(readOpening(doc(`<h1>Green tea</h1>${subject}`)))).toBe(
      'not_applicable',
    );
    const product = `<script type="application/ld+json">${JSON.stringify({ '@type': 'Product', name: 'Tea' })}</script>`;
    expect(
      opensWithSubject(readOpening(doc(`<h1>Green tea</h1>${subject}${filler}`, product))),
    ).toBe('not_applicable');
    expect(readOpening(doc('<div id="root"></div><script src="/app.js"></script>'))).toBeNull();
    expect(opensWithSubject(null)).toBe('unread');
  });
});

describe('a candidate stays out of the product until it is measured and ruled on', () => {
  it('is unscored, and is not a content check the contract, the database or the pipeline knows', () => {
    for (const [name, def] of Object.entries(CANDIDATE_CHECKS)) {
      expect(def.scored, name).toBe(false);
      expect(Object.hasOwn(CONTENT_CHECKS, name), name).toBe(false);
      expect(ContentCheckSchema.safeParse(name).success, name).toBe(false);
    }
    expect(Object.keys(CANDIDATE_CHECKS)).toEqual(['heading_order', 'opens_with_subject']);
  });

  it('no source outside this module imports it, tests apart: engine, worker, web app, Inngest', () => {
    const root = join(__dirname, '..', '..', '..', '..', '..');
    const trees = [
      'packages/engine/src',
      'packages/worker/src',
      'apps/web/lib',
      'apps/web/app',
      'inngest',
    ];
    const walk = (dir: string): string[] =>
      readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
        e.name === 'node_modules'
          ? []
          : e.isDirectory()
            ? walk(join(dir, e.name))
            : /\.(ts|tsx|mts)$/.test(e.name)
              ? [join(dir, e.name)]
              : [],
      );
    const files = trees.flatMap((t) => walk(join(root, t)));
    expect(files.length).toBeGreaterThan(500);
    const importers = files.filter(
      (f) =>
        // Tests may import it: the claim is about what runs in the product.
        !/content[\\/]candidates\.ts$|\.test\.tsx?$/.test(f) &&
        importsCandidates(readFileSync(f, 'utf8')),
    );
    expect(importers).toEqual([]);
  });

  // The rule is about a shape, so the matcher is tried on every way a module can be loaded and spelled
  // (§10, matcher class), and on near names it must not take.
  it.each([
    "import { CANDIDATE_CHECKS } from './candidates.js';",
    'import { headingOrder } from "../content/candidates";',
    "import candidates from './candidates';",
    "import * as c from './candidates.ts';",
    "import './candidates';",
    'import "./content/candidates.js"',
    "import {\n  readOpening,\n} from\n  './candidates.js';",
    "export { HOOK } from './candidates.js';",
    "export * from './candidates';",
    "const c = await import('./candidates.js');",
    'const c = import ( "./candidates" );',
    "const c = require('./candidates');",
    "const c = require ( '../v2/content/candidates.js' );",
    'import x from `./candidates`;',
  ])('takes %j as an import of the module', (source) => {
    expect(importsCandidates(source)).toBe(true);
  });

  it.each([
    "import { x } from './candidates-list';",
    "import { x } from './not-candidates';",
    "import { x } from './candidatesX.js';",
    '// the candidate checks are measured first',
    "const name = 'candidates';",
  ])('does not take %j', (source) => {
    expect(importsCandidates(source)).toBe(false);
  });
});

describe('the shared does-not-apply gate on the candidates (rule-changes §1)', () => {
  const doc = (body: string, head = '') =>
    `<!doctype html><html><head>${head}</head><body>${body}</body></html>`;
  /** A paragraph of n words (n a multiple of 10): a first sentence on the subject, then plain ten-word sentences. */
  const para = (n: number) =>
    `<p>Green tea is brewed from the leaves of the plant. ${Array.from(
      { length: n / 10 - 1 },
      (_, i) => `Sentence ${i} has exactly ten words in it, no more.`,
    ).join(' ')}</p>`;

  it('a shell is unread for both: an H1 with no text, or no prose block after the H1', () => {
    for (const body of [
      `<h1></h1><h2>A</h2>${para(40)}<h2>B</h2>`,
      '<h1>Green tea</h1><h2>Related videos</h2><ul><li>One video here</li></ul>',
    ]) {
      expect(readOutline(doc(body)), body).toBeNull();
      expect(readOpening(doc(body)), body).toBeNull();
    }
  });

  it('a page with no H1 markup is still judged by heading_order: no H1 fails', () => {
    expect(headingOrder(readOutline(doc(`<h2>A</h2>${para(40)}<h3>B</h3>`)))).toBe('fail');
  });

  it('opens_with_subject does not apply to a listing, a product page without a Product node, or under 150 words of prose', () => {
    const body = `<h1>Green tea</h1>${para(160)}`;
    expect(opensWithSubject(readOpening(doc(body)))).toBe('pass');
    const ld = (o: unknown) => `<script type="application/ld+json">${JSON.stringify(o)}</script>`;
    for (const head of [
      ld({ '@type': 'CollectionPage' }),
      ld({ '@type': 'Offer', price: '9' }),
      '<meta property="og:type" content="product">',
    ]) {
      expect(opensWithSubject(readOpening(doc(body, head))), head).toBe('not_applicable');
    }
    // Mostly linked headings make a listing only under 150 words of the page's own prose (CTO note 044):
    // an article ending in related posts is judged; a short intro over linked posts with teasers is not.
    const linked = [1, 2, 3].map((i) => `<h2><a href="/post-${i}">Post ${i}</a></h2>`).join('');
    expect(opensWithSubject(readOpening(doc(`${body}${linked}`)))).toBe('pass');
    const teasers = [1, 2, 3]
      .map((i) => `<h2><a href="/post-${i}">Post ${i}</a></h2>${para(60)}`)
      .join('');
    expect(opensWithSubject(readOpening(doc(`<h1>Green tea</h1>${para(40)}${teasers}`)))).toBe(
      'not_applicable',
    );
    const thin = `<h1>Green tea</h1>${para(40)}<ul>${`<li>${para(30)}</li>`.repeat(5)}</ul>`;
    expect(opensWithSubject(readOpening(doc(thin)))).toBe('not_applicable');
  });
});

describe('heading_order sets aside the same site chrome as the reader (rule-changes §2)', () => {
  it('reads past dialogs, hidden panels and sidebar or footer tokens, and keeps a breadcrumb H1 and an article footer', () => {
    expect(
      readOutline(
        page(
          `<nav aria-label="breadcrumb"><ol><li><h1>T</h1></li></ol></nav>${prose}<h2>A</h2>` +
            `<dialog><h4>Search</h4></dialog><div hidden><h5>Cart</h5></div><div class="sidebar"><h4>Recent</h4></div>` +
            `<div id="footer"><h5>Links</h5></div><article><h3>B</h3>${prose}<footer><h3>Share</h3></footer></article>`,
        ),
      ),
    ).toEqual({ levels: [1, 2, 3, 3] });
  });
});

describe('opens_with_subject reads the first prose block as the lead (rule-changes §2)', () => {
  const filler = Array.from(
    { length: 16 },
    (_, i) => `<p>Filler sentence ${i} has ten words in it, no more.</p>`,
  ).join('');
  const doc = (body: string, head = '') =>
    `<!doctype html><html><head>${head}</head><body>${body}${filler}</body></html>`;
  const leadOf = (body: string, head = '') => readOpening(doc(body, head))!.lead;
  const LEAD = '<p>Green tea is brewed from the unoxidised leaves of the tea plant.</p>';
  const lead = 'Green tea is brewed from the unoxidised leaves of the tea plant.';

  it('whatever its punctuation: a question or an exclamation is the lead, not passed over', () => {
    expect(
      leadOf(`<h1>Green tea</h1><p>Still not sure which tea to brew tonight?</p>${LEAD}`),
    ).toBe('Still not sure which tea to brew tonight?');
    expect(
      leadOf(`<h1>Green tea</h1><p>Good morning to every tea lover out there!</p>${LEAD}`),
    ).toBe('Good morning to every tea lover out there!');
    expect(
      opensWithSubject(
        readOpening(
          doc(`<h1>Green tea</h1><p>Still not sure which tea to brew tonight?</p>${LEAD}`),
        ),
      ),
    ).toBe('fail');
  });

  it.each([
    [
      'a WordPress caption',
      '<p class="wp-caption-text">The tea garden at the research station in spring.</p>',
    ],
    [
      'a figure',
      '<figure><img src="/a.jpg"><p>The tea garden at the research station in spring.</p></figure>',
    ],
    ['a dek in the header that holds the title', null],
    [
      'an epigraph with its attribution',
      '<p>“I drink it every morning, and I will until the end.” - Jane Poet</p>',
    ],
    [
      'an epigraph with its attribution on the next line',
      '<blockquote>“I drink it every morning, and I will until the end.”</blockquote><p>— Jane Poet, a writer from the hills</p>',
    ],
    [
      'a notice',
      '<div role="alert"><p>If you read us on social media, that is changing soon.</p></div>',
    ],
  ])('passes over %s', (_, before) => {
    const body =
      before === null
        ? `<header><h1>Green tea</h1><p>Why one cup a day changed a whole town.</p></header>${LEAD}`
        : `<h1>Green tea</h1>${before}${LEAD}`;
    expect(leadOf(body)).toBe(lead);
  });

  it.each([
    ['a lone symbol', '<h1>*</h1>'],
    ['a link to the site root', '<header><h1><a href="/">Leaf Journal</a></h1></header>'],
    ['an absolute link to the site root', '<h1><a href="https://leaf.test/">Leaf Journal</a></h1>'],
    ['the og:site_name', '<h1>Leaf Journal</h1>'],
  ])('reads after a later H1 when the first is %s', (_, first) => {
    const head = '<meta property="og:site_name" content="leaf journal">';
    const body = `${first}<p>A blog about leaves, cups and kettles, since the year two thousand.</p><h1>Green tea</h1>${LEAD}`;
    expect(leadOf(body, head)).toBe(lead);
  });

  it('keeps the first H1 when no later one exists, and when the first is the page title', () => {
    const body =
      '<h1><a href="/">Leaf Journal</a></h1><p>A blog about leaves, cups and kettles, since the year two thousand.</p>';
    expect(leadOf(body)).toBe(
      'A blog about leaves, cups and kettles, since the year two thousand.',
    );
    expect(
      leadOf(
        `<h1>Green tea</h1>${LEAD}<h1>Related</h1><p>Five more teas to try this year, one each season.</p>`,
      ),
    ).toBe(lead);
  });

  it('the first sentence keeps a dotted abbreviation whole, and does not end at a "?" before a lower-case word', () => {
    // The sentence below is adapted from the shape of one drawn page's opening (a figure, then "U.S."),
    // not quoted from it: the words are this test's own (CTO note 046.2).
    expect(
      leadOf(
        '<h1>Veterans</h1><p>Out of 9 million U.S. veterans, about half live in rural areas. More follows.</p>',
      ),
    ).toBe('Out of 9 million U.S. veterans, about half live in rural areas.');
    expect(
      leadOf(
        '<h1>Kettles</h1><p>Is a kettle worth it? not always, as the cheaper pans boil water too. More follows.</p>',
      ),
    ).toBe('Is a kettle worth it? not always, as the cheaper pans boil water too.');
  });
});

describe('heading_order counts an H1 only with words (sheet Q5: exactly one H1 with words)', () => {
  it('an H1 of a lone symbol is not an H1: beside the title it is no second H1', () => {
    expect(readOutline(page(`<h1>“</h1><h1>T</h1>${prose}<h2>A</h2>`))).toEqual({ levels: [1, 2] });
    expect(verdict(`<h1>“</h1><h1>T</h1>${prose}<h2>A</h2>`)).toBe('pass');
  });

  it('a page whose only H1 is a symbol has no H1, and fails', () => {
    expect(verdict(`<h1>*</h1>${prose}<h2>A</h2><h3>B</h3>`)).toBe('fail');
  });

  it('a lower heading of a symbol is kept as it was', () => {
    expect(readOutline(page(`<h1>T</h1>${prose}<h2>*</h2><h3>B</h3>`))).toEqual({
      levels: [1, 2, 3],
    });
  });
});
