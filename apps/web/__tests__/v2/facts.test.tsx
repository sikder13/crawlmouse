/**
 * The card of facts beside a page's head: its title is drawn outside the list, so the <dl> holds only
 * its dt/dd groups (axe `definition-list`, which tests/visual/a11y.spec.ts runs on every screen).
 */
import { JSDOM } from 'jsdom';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Facts } from '../../components/v2/screens/account/Facts';

describe('Facts', () => {
  it('names the list by its title, and the list holds only div > dt + dd', () => {
    const html = renderToStaticMarkup(
      <Facts
        title="This account"
        rows={[
          { label: 'Sites', value: '4 of 5', note: 'and a staging site' },
          { label: 'Plan', value: 'Agency', note: null },
        ]}
        data-v2-x=""
      />,
    );
    const dl = new JSDOM(html).window.document.querySelector('dl')!;
    expect(dl.getAttribute('aria-label')).toBe('This account');
    expect(dl.hasAttribute('data-v2-x')).toBe(true);
    expect(
      Array.from(dl.children).map((c) => [
        c.tagName,
        ...Array.from(c.children).map((x) => x.tagName),
      ]),
    ).toEqual([
      ['DIV', 'DT', 'DD'],
      ['DIV', 'DT', 'DD'],
    ]);
  });
});
