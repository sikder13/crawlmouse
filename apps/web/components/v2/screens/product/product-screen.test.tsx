/**
 * The Product page as rendered (note 030): the hero's evidence follows the ARIA tabs pattern with one
 * window shown and the rest held in place, the page has one orange element, its marks follow the
 * Goal 1 switch, and it names no real audit. What it cannot see: layout, which the visual baselines
 * hold, and the keyboard handling, which runs only in a browser (tests/visual).
 */
import { JSDOM } from 'jsdom';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { COMING_SOON, type Features } from '../../../../lib/v2/features';
import { PRODUCT_COPY } from '../../../../lib/v2/copy/product';
import { productView, type HeroKey } from '../../../../lib/v2/view/product';
import { ProductScreen } from './ProductScreen';
import { shortUa } from './CrawlerTable';
import { BrandLink } from '../../BrandLink';
import s from './ProductScreen.module.css';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

vi.mock('server-only', () => ({}));
const { shownFeatures } = await import('../../../../lib/feature-switch');

const TODAY =
  'ai_letter:coming,nojs:coming,rendering:coming,agency_white_label:coming,agency_domain:coming';
const FLAGS = { billing: true, agencySales: true, accountDoor: true, checksPublic: true };

function render(
  value = TODAY,
  audit: 'live' | 'home-link' = 'live',
  hero: HeroKey = 'thin',
): Document {
  const features: Features = shownFeatures({ V2_HIDE_FEATURES: value });
  const markup = renderToStaticMarkup(
    <ProductScreen data={productView(FLAGS, features)} audit={audit} hero={hero} />,
  );
  return new JSDOM(markup).window.document;
}

describe('the hero’s evidence', () => {
  it('is four tabs, one selected and in the tab order', () => {
    const doc = render();
    const tabs = [...doc.querySelectorAll('[role="tab"]')];
    expect(tabs).toHaveLength(4);
    expect(tabs.filter((t) => t.getAttribute('aria-selected') === 'true')).toHaveLength(1);
    expect(tabs.map((t) => t.getAttribute('tabindex'))).toEqual(['0', '-1', '-1', '-1']);
  });

  it('draws every window, each labelled by its tab, and hides all but the chosen one', () => {
    for (const key of ['thin', 'ch', 'bad', 'ok'] as const) {
      const doc = render(TODAY, 'live', key);
      const panels = [...doc.querySelectorAll('[role="tabpanel"]')];
      expect(panels).toHaveLength(4);
      for (const p of panels) {
        const tab = doc.getElementById(p.getAttribute('aria-labelledby')!);
        expect(tab?.getAttribute('aria-controls')).toBe(p.id);
      }
      expect(
        panels.filter((p) => !p.hasAttribute('data-off')).map((p) => p.getAttribute('data-s')),
      ).toEqual([key]);
    }
  });
});

describe('the chapters (rule 10; owner decision on issue #426)', () => {
  it('render no 01/02/03/04 numbering and no kicker label, and keep their headings', () => {
    const doc = render();
    const main = doc.querySelector('main')!;
    expect(main.querySelectorAll('[data-kicker]')).toHaveLength(0);
    // No element whose own text is a chapter number.
    for (const el of main.querySelectorAll('*')) {
      const own = [...el.childNodes]
        .filter((n) => n.nodeType === 3)
        .map((n) => n.textContent!.trim())
        .join(' ')
        .trim();
      expect(own, el.outerHTML.slice(0, 120)).not.toMatch(/^0[1-9]$/);
    }
    // Each chapter's head is its h2 alone, and the h2s are unchanged.
    const chapters = [...main.querySelectorAll('[data-node]')];
    expect(chapters.length).toBeGreaterThanOrEqual(4);
    const heads = chapters.map((n) => n.querySelector('h2')?.textContent);
    for (const h2 of [
      PRODUCT_COPY.chapters.access.h2,
      PRODUCT_COPY.chapters.grade.h2,
      PRODUCT_COPY.chapters.fix.h2,
      PRODUCT_COPY.chapters.proven.h2,
    ])
      expect(heads).toContain(h2);
    const titles: string[] = Object.values(PRODUCT_COPY.chapters).flatMap((ch) =>
      typeof ch.h2 === 'string' ? [ch.h2] : [],
    );
    const chapterH2s = [...main.querySelectorAll('h2')].filter((h) =>
      titles.includes(h.textContent!),
    );
    expect(chapterH2s.length).toBe(titles.length);
    for (const h2 of chapterH2s) {
      expect(h2.previousElementSibling?.outerHTML ?? null, h2.textContent!).toBeNull();
    }
  });
});

describe('the page', () => {
  it('carries the product’s logo: the header’s and the footer’s brand are the shared BrandLink', () => {
    const shared = new JSDOM(renderToStaticMarkup(<BrandLink />)).window.document.body.innerHTML;
    const brands = [...render().querySelectorAll('a[aria-label="Crawlmouse home"]')];
    expect(brands).toHaveLength(2);
    for (const b of brands) expect(b.outerHTML).toBe(shared);
  });

  it('keeps its styles inside its content: the palette class is its own main, beside the shell’s header and footer (note 041)', () => {
    const doc = render();
    const scoped = [...doc.querySelectorAll('*')].filter((e) => e.classList.contains(s.m2!));
    expect(scoped).toHaveLength(1);
    expect(scoped[0]!.tagName).toBe('MAIN');
    const header = doc.querySelector('[data-v2-shell] > header');
    const footer = doc.querySelector('[data-v2-footer]');
    expect(header).not.toBeNull();
    expect(footer).not.toBeNull();
    for (const shell of [header!, footer!]) {
      expect(shell.closest(`.${s.m2}`)).toBeNull();
      expect(scoped[0]!.contains(shell)).toBe(false);
    }
  });

  it('every rule of its stylesheet starts at that palette class, so none can reach the shell', () => {
    const css = readFileSync(join(__dirname, 'ProductScreen.module.css'), 'utf8').replace(
      /\/\*[\s\S]*?\*\//g,
      '',
    );
    const selectors: string[] = [];
    for (const m of css.matchAll(/([^{}]+)\{/g)) {
      const prelude = m[1]!.trim();
      if (prelude.startsWith('@') || /^(from|to|\d+%)/.test(prelude)) continue;
      selectors.push(...prelude.split(',').map((x) => x.trim().replace(/\s+/g, ' ')));
    }
    expect(selectors.length).toBeGreaterThan(100);
    // A theme hook on <html> may come first; then the page's own class.
    const own = (x: string) => /^(:global\(html(?:[^()]|\([^()]*\))*\) )?\.m2(?![\w-])/.test(x);
    expect(selectors.filter((x) => !own(x))).toEqual([]);
    // The check is live: a rule naming the shell's footer, or an element at the top, fails it.
    expect(['footer h3', '.m2x h2', 'h2', ':global(html) h2'].map(own)).toEqual([
      false,
      false,
      false,
      false,
    ]);
  });

  it('has one h1', () => {
    expect(render().querySelectorAll('h1')).toHaveLength(1);
  });

  it('has the accents product-v2.html draws: the hero’s and the closing audit buttons, the plans’ Pro', () => {
    const primary = [...render().querySelectorAll('[data-v2-primary]')].map((e) =>
      e.textContent?.trim(),
    );
    // :853, :981, :990 (note 111); the middle form's button (:938) is plain.
    expect(primary).toEqual(['Start the audit', 'Start with 14 days of Pro', 'Start the audit']);
  });

  it('with the audit route closed, sends each form to the home’s audit instead', () => {
    const doc = render(TODAY, 'home-link');
    expect(doc.querySelectorAll('form')).toHaveLength(0);
    expect(doc.querySelectorAll('main a[href="/"]').length).toBeGreaterThanOrEqual(3);
  });

  it('labels the example as one', () => {
    expect(render().body.textContent).toContain(PRODUCT_COPY.exampleAudit);
  });

  it('shows the engine’s AI score as the audit overview does: 38.75', () => {
    expect(render().body.textContent).toContain('38.75');
  });

  it('names no real audit', () => {
    expect(render().body.textContent).not.toMatch(/nahltech/i);
  });

  it('names no page about how the grade works in its chapters: none exists', () => {
    // The shared footer lists it as planned, unlinked; that is the footer's, not this page's.
    for (const value of [TODAY, '']) {
      const main = render(value).querySelector('main')!;
      expect(main.textContent).not.toMatch(/how the grade works/i);
      expect(main.querySelectorAll('a[href*="grade"]')).toHaveLength(0);
    }
  });
});

describe('marks follow the switch', () => {
  it('today, "Coming soon" is drawn', () => {
    expect(render(TODAY).body.textContent).toContain(COMING_SOON);
  });

  it('after the switch-on, "Coming soon" is gone and Goal 2’s own brand is still marked', () => {
    const doc = render('');
    expect(doc.body.textContent).not.toContain(COMING_SOON);
    const brand = [...doc.querySelectorAll('tr')].find(
      (tr) => tr.firstElementChild?.textContent === PRODUCT_COPY.plans.rows.brand,
    );
    expect(brand?.querySelector('td[data-l="Agency"] span')?.textContent).toBe('coming');
  });

  it('with ai_letter hidden, no AI score is drawn', () => {
    expect(render('ai_letter').body.textContent).not.toContain('38.75');
  });
});

describe('headings', () => {
  it('never skip a level (axe heading-order): each is at most one below the last', () => {
    const levels = [...render().querySelectorAll('h1, h2, h3, h4, h5, h6')]
      .filter((h) => !h.closest('[aria-hidden="true"]'))
      .map((h) => Number(h.tagName[1]));
    expect(levels.length).toBeGreaterThan(3);
    const skips = levels.filter((l, i) => i > 0 && l > levels[i - 1]! + 1);
    expect(skips).toEqual([]);
  });

  it('the sample pages drawn in the evidence pane add no headings to the outline', () => {
    // aria-hidden hides them from screen readers, not from a search engine's heading outline.
    const pane = [...render().querySelectorAll('[aria-hidden="true"]')];
    expect(pane.some((el) => el.textContent?.includes('Ridge 2P Tent'))).toBe(true);
    const inPane = pane.flatMap((el) => [...el.querySelectorAll('h1, h2, h3, h4, h5, h6')]);
    expect(inPane.map((h) => h.textContent)).toEqual([]);
  });
});

describe('the user agent at phone widths', () => {
  const UA =
    'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; PerplexityBot/1.0; +https://perplexity.ai/perplexitybot)';

  it('is cut in text at a space, with an ellipsis, so no clamp hides part of it', () => {
    const short = shortUa(UA);
    expect(short.endsWith('…')).toBe(true);
    expect(short.length).toBeLessThanOrEqual(57);
    expect(UA.startsWith(short.slice(0, -1))).toBe(true);
    expect(UA[short.length - 1]).toBe(' ');
  });

  it('is left whole when it is already short', () => {
    expect(shortUa('Googlebot/2.1')).toBe('Googlebot/2.1');
  });

  it('is left whole when its first word alone is too long, so no word is split', () => {
    const one = `Bot/${'x'.repeat(70)} (+https://example.test)`;
    expect(shortUa(one)).toBe(one);
  });
});

// Note 101 (owner): the closing block shows both grades of the example, from the page's own figures,
// and the reader's side promises both letters.
describe('the closing block', () => {
  const closing = (value = TODAY) => {
    const features: Features = shownFeatures({ V2_HIDE_FEATURES: value });
    const data = productView(FLAGS, features);
    const markup = renderToStaticMarkup(<ProductScreen data={data} audit="live" hero="thin" />);
    const doc = new JSDOM(markup).window.document;
    const end = doc.getElementById('start')!;
    const texts: string[] = [];
    const walk = doc.createTreeWalker(end, 4);
    for (let n = walk.nextNode(); n; n = walk.nextNode()) texts.push(n.textContent!);
    const words = texts.join(' ').replace(/\s+/g, ' ');
    const letters = [...end.querySelectorAll('svg[role="img"]')].map((e) =>
      e.getAttribute('aria-label'),
    );
    return { data, words, letters };
  };

  it('shows the example’s Technical SEO and AI readability grades, as the grade chapter does', () => {
    const { data, words, letters } = closing();
    const ai = data.grade.ai!;
    expect(ai).not.toBeNull();
    expect(words).toContain(`Technical SEO ${data.grade.technical.score} / 100`);
    expect(words).toContain(`AI readability ${ai.score} / 100`);
    expect(letters.slice(0, 2)).toEqual([
      `Grade ${data.grade.technical.letter}`,
      `Grade ${ai.letter}`,
    ]);
  });

  it('is B 79 and F 38.75 on the example check', () => {
    const { words, letters } = closing();
    expect(letters.slice(0, 2)).toEqual(['Grade B', 'Grade F']);
    expect(words).toContain('Technical SEO 79 / 100');
    expect(words).toContain('AI readability 38.75 / 100');
  });

  it('promises the reader both letters', () => {
    const { words, letters } = closing();
    expect(letters.slice(2)).toEqual(['Grade withheld', 'Grade withheld']);
    expect(words).toContain('Your letters, a few minutes away');
  });

  it('shows Technical SEO alone where the switch hides the AI letter', () => {
    const { words, letters } = closing('ai_letter');
    expect(words).not.toContain('AI readability');
    expect(letters).toEqual(['Grade B', 'Grade withheld']);
    expect(words).toContain('Your letter, a few minutes away');
  });
});
