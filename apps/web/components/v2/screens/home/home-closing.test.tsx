/**
 * Note 110 item 3: Home's closing block shows what #331 gives Product's, by the same component:
 * the example's B 79 and F 38.75, and the reader's two empty letters.
 */
import { JSDOM } from 'jsdom';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { Features } from '../../../../lib/v2/features';
import { productView } from '../../../../lib/v2/view/product';
import { ProductScreen } from '../product/ProductScreen';
import { homePage } from './home-page';
import { HomeScreen } from './HomeScreen';

vi.mock('server-only', () => ({}));
const { shownFeatures } = await import('../../../../lib/feature-switch');

/** Production's switch value (product-screen.test.tsx's TODAY): the AI letter marked coming. */
const TODAY =
  'ai_letter:coming,nojs:coming,rendering:coming,agency_white_label:coming,agency_domain:coming';
const FLAGS = { billing: true, agencySales: true, accountDoor: true, checksPublic: true };

/** The closing block: the aria-hidden element whose first card reads "Example · …". */
function closingOf(markup: string) {
  const doc = new JSDOM(markup).window.document;
  // The page can say "Example · …" elsewhere; the closing block's label sits in an aria-hidden block.
  const block = [...doc.querySelectorAll('div')]
    .filter((d) => /^Example · /.test(d.textContent ?? '') && d.children.length === 0)
    .map((d) => d.closest('[aria-hidden="true"]'))
    .find((b) => b !== null)!;
  const words = (block.textContent ?? '').replace(/\s+/g, ' ');
  const letters = [...block.querySelectorAll('svg[role="img"]')].map((e) =>
    e.getAttribute('aria-label'),
  );
  return { block, words, letters };
}

const home = (value = TODAY) => {
  const features: Features = shownFeatures({ V2_HIDE_FEATURES: value });
  return closingOf(renderToStaticMarkup(createElement(HomeScreen, homePage(features))));
};
const product = (value = TODAY) => {
  const features: Features = shownFeatures({ V2_HIDE_FEATURES: value });
  return closingOf(
    renderToStaticMarkup(
      createElement(ProductScreen, { data: productView(FLAGS, features), audit: 'live' }),
    ),
  );
};

describe('Home’s closing block', () => {
  it('shows the example’s B 79 and F 38.75, with production’s switch', () => {
    const { words, letters } = home();
    expect(letters.slice(0, 2)).toEqual(['Grade B', 'Grade F']);
    expect(words).toContain('Technical SEO 79 / 100');
    expect(words).toContain('AI readability 38.75 / 100');
  });

  it('promises the reader both letters', () => {
    const { words, letters } = home();
    expect(letters.slice(2)).toEqual(['Grade withheld', 'Grade withheld']);
    expect(words).toContain('Your letters, a few minutes away');
  });

  it('shows Technical SEO alone where the switch hides the AI letter', () => {
    const { words, letters } = home('ai_letter');
    expect(words).not.toContain('AI readability');
    expect(letters).toEqual(['Grade B', 'Grade withheld']);
    expect(words).toContain('Your letter, a few minutes away');
  });

  it('is Product’s block: the same elements and words, only the reader’s label differs', () => {
    for (const value of [TODAY, 'ai_letter']) {
      const shape = (b: Element) => [...b.querySelectorAll('*')].map((e) => e.tagName).join(' ');
      const h = home(value);
      const p = product(value);
      // Home's label wraps the domain in a span its page script fills (`data-h`); text, as Product's.
      const spans = [...h.block.querySelectorAll('[data-h]')];
      expect(spans).toHaveLength(1);
      spans.forEach((e) => e.replaceWith(e.textContent ?? ''));
      expect(shape(h.block)).toEqual(shape(p.block));
      expect(h.words).toEqual(p.words);
    }
  });
});
