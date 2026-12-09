// @vitest-environment jsdom
/**
 * Q2's FAIL on #346 (note 163): three parts of the legal pages' contents rail were held by no test,
 * and the visual harness cannot see them at a full-height viewport. Each case below is red with its
 * rule removed:
 * - the rail stays in view while the page scrolls (`.toc { position: sticky }`);
 * - a heading reached by its #anchor lands under the header, not behind it (`scroll-margin-top`);
 * - after a hash navigation, the link of the section now at the top carries aria-current="location".
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ContentsRail } from './ContentsRail';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const css = readFileSync(
  join(__dirname, '..', '..', '..', 'components', 'v2', 'longform', 'longform.module.css'),
  'utf8',
).replace(/\/\*[\s\S]*?\*\//g, '');
/** The declarations of the top-level rules whose selector list is exactly `selector`. */
const decls = (selector: string) =>
  [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .filter((m) => (m[1] ?? '').trim().replace(/\s+/g, ' ') === selector)
    .map((m) => (m[2] ?? '').replace(/\s+/g, ' ').trim())
    .join(' ');

describe('the rail and the headings, in longform.module.css', () => {
  it('keeps the rail in view: .toc is sticky, under the header', () => {
    expect(decls('.toc')).toMatch(/(^|; )position: sticky;/);
    expect(decls('.toc')).toMatch(/(^|; )top: 88px;/);
  });

  it.each(['.body h2', '.body h3'])(
    'lands a heading reached by its anchor under the header: %s has scroll-margin-top',
    (selector) => {
      expect(decls(selector)).toMatch(/(^|; )scroll-margin-top: 88px;/);
    },
  );
});

describe('ContentsRail: the section being read', () => {
  const ENTRIES = [
    { id: 'one', text: 'One' },
    { id: 'two', text: 'Two' },
    { id: 'three', text: 'Three' },
  ];
  /** Where each heading's top sits in the window; a scroll moves them. */
  const tops: Record<string, number> = {};
  let root: Root | null = null;

  beforeEach(() => {
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      cb(0);
      return 1;
    });
    vi.stubGlobal('cancelAnimationFrame', () => undefined);
    for (const [i, e] of ENTRIES.entries()) {
      const h = document.createElement('h2');
      h.id = e.id;
      tops[e.id] = 200 + i * 800;
      h.getBoundingClientRect = () => ({ top: tops[e.id]! }) as DOMRect;
      document.body.appendChild(h);
    }
    const host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    act(() => root!.render(<ContentsRail entries={ENTRIES} />));
  });

  afterEach(() => {
    act(() => root?.unmount());
    root = null;
    document.body.innerHTML = '';
    vi.unstubAllGlobals();
  });

  const marked = () =>
    [...document.querySelectorAll('nav[aria-label="On this page"] a')].map((a) => [
      a.getAttribute('href'),
      a.getAttribute('aria-current'),
    ]);

  it('marks the first section on arrival', () => {
    expect(marked()).toEqual([
      ['#one', 'location'],
      ['#two', null],
      ['#three', null],
    ]);
  });

  it('after a hash navigation to #three, marks that link aria-current="location", and only it', () => {
    // Following #three scrolls it to the top (its scroll-margin under the header) and fires scroll.
    tops.one = -1400;
    tops.two = -600;
    tops.three = 88;
    act(() => {
      window.location.hash = '#three';
      window.dispatchEvent(new Event('scroll'));
    });
    expect(marked()).toEqual([
      ['#one', null],
      ['#two', null],
      ['#three', 'location'],
    ]);
  });
});
