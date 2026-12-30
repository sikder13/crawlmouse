import { renderToStaticMarkup } from 'react-dom/server';
import type { ReactElement } from 'react';
import { JSDOM } from 'jsdom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HOME_COPY } from '../../lib/v2/copy/home';
import AboutPage, { metadata } from './page';

const docOf = (el: ReactElement) =>
  new JSDOM(`<body>${renderToStaticMarkup(el)}</body>`).window.document;
const words = (el: Element) => (el.textContent ?? '').replace(/\s+/g, ' ').trim();
const mainOf = () => docOf(<AboutPage />).querySelector('main')!;

/** Issue #664's words, in its order, written out as independent truth. */
const COMPANY = 'Crawlmouse is made by Nahl Technologies Inc., located in Indiana, USA.';
const WHAT_IT_DOES = [
  'Crawlmouse crawls your site, shows you what each crawler got back, and keeps checking.',
  'We compare what a browser renders with what the crawler receives, page by page, and grade it.',
  'Mark the fix done and the site is re-checked.',
];

afterEach(() => vi.unstubAllEnvs());

describe('/about', () => {
  it('is headed About Crawlmouse, in one h1, with its own metadata and canonical', () => {
    const doc = docOf(<AboutPage />);
    expect([...doc.querySelectorAll('h1')].map(words)).toEqual(['About Crawlmouse']);
    expect(doc.querySelectorAll('main')).toHaveLength(1);
    expect(metadata.title).toBe('About');
    expect(metadata.alternates.canonical).toBe('/about');
  });

  it('says who makes it, what it does, then Contact, and nothing else', () => {
    const main = mainOf();
    const said = [...main.querySelectorAll('h1, p')].map(words);
    expect(said).toEqual(['About Crawlmouse', COMPANY, WHAT_IT_DOES.join(' '), 'Contact']);
    expect(words(main)).toBe(said.join(''));
  });

  it('links the company to its site, then Contact', () => {
    expect(
      [...mainOf().querySelectorAll('a')].map((a) => [words(a), a.getAttribute('href')]),
    ).toEqual([
      ['Nahl Technologies Inc.', 'https://nahltech.com'],
      ['Contact', '/contact'],
    ]);
  });

  it('says what it does in Home’s own sentences, after the first', () => {
    expect(HOME_COPY.words.sub).toContain(WHAT_IT_DOES[1]);
    expect(HOME_COPY.proof.sub).toContain(WHAT_IT_DOES[2]);
  });

  it('carries no figure and no control', () => {
    const main = mainOf();
    expect(words(main)).not.toMatch(/\d/);
    expect(main.querySelectorAll('form, input, textarea, select, button')).toHaveLength(0);
  });

  it('is the same page with V2_CHECKS_PUBLIC on and off: no switch hides it', () => {
    vi.stubEnv('V2_CHECKS_PUBLIC', '');
    const off = mainOf().outerHTML;
    vi.stubEnv('V2_CHECKS_PUBLIC', '1');
    expect(mainOf().outerHTML).toBe(off);
  });
});
