import { renderToStaticMarkup } from 'react-dom/server';
import type { ReactElement } from 'react';
import { JSDOM } from 'jsdom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PrivacyScreen } from '../../components/v2/screens/legal/PrivacyScreen';
import ContactPage, { metadata } from './page';

const docOf = (el: ReactElement) =>
  new JSDOM(`<body>${renderToStaticMarkup(el)}</body>`).window.document;
const words = (el: Element) => (el.textContent ?? '').replace(/\s+/g, ' ').trim();
const mainOf = () => docOf(<ContactPage />).querySelector('main')!;

/** Issue #665's links, in its order, written out as independent truth. */
const LINKS = [
  ['Privacy requests', '/privacy#how-to-exercise-your-rights-and-our-timelines'],
  ['Takedown', '/takedown'],
  ['Our crawler', '/bot'],
  ['Status', '/status'],
];

afterEach(() => vi.unstubAllEnvs());

describe('/contact', () => {
  it('is titled Contact, in one h1, with its own metadata and canonical', () => {
    const doc = docOf(<ContactPage />);
    expect([...doc.querySelectorAll('h1')].map(words)).toEqual(['Contact']);
    expect(doc.querySelectorAll('main')).toHaveLength(1);
    expect(metadata.title).toBe('Contact');
    expect(metadata.alternates.canonical).toBe('/contact');
  });

  it('says the address, then the reply time, then the four links, and nothing else', () => {
    const main = mainOf();
    expect([...main.querySelectorAll('h1, p, li')].map(words)).toEqual([
      'Contact',
      'support@crawlmouse.com',
      'We reply within one business day.',
      ...LINKS.map(([label]) => label),
    ]);
    expect(words(main)).toBe([...main.querySelectorAll('h1, p, li')].map(words).join(''));
  });

  it('links the address as mail, then the four pages in order', () => {
    expect(
      [...mainOf().querySelectorAll('a')].map((a) => [words(a), a.getAttribute('href')]),
    ).toEqual([['support@crawlmouse.com', 'mailto:support@crawlmouse.com'], ...LINKS]);
  });

  it('names no other email address', () => {
    const found = mainOf().innerHTML.match(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g) ?? [];
    expect(new Set(found)).toEqual(new Set(['support@crawlmouse.com']));
  });

  it('points Privacy requests at the section of /privacy that says how to exercise privacy rights', () => {
    const id = LINKS[0]![1]!.split('#')[1]!;
    const heading = docOf(<PrivacyScreen />).getElementById(id);
    expect(heading?.tagName).toBe('H2');
    expect(words(heading!)).toBe('How to exercise your rights, and our timelines');
  });

  it('has no form and no control in main', () => {
    expect(mainOf().querySelectorAll('form, input, textarea, select, button')).toHaveLength(0);
  });

  it.each(['', '1'])('is the same page with V2_CHECKS_PUBLIC=%j: no switch hides it', (flag) => {
    vi.stubEnv('V2_CHECKS_PUBLIC', '');
    const off = mainOf().outerHTML;
    vi.stubEnv('V2_CHECKS_PUBLIC', flag);
    expect(mainOf().outerHTML).toBe(off);
  });
});
