// @vitest-environment jsdom
import { describe, it, expect, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ContentScreen } from '../../components/v2/screens/segment/ContentScreen';
import { NoJsScreen } from '../../components/v2/screens/segment/NoJsScreen';
import { SEGMENT_PREVIEWS } from '../../app/(v2-preview)/v2-preview/_preview/segments';
import { nojsView } from '../../lib/v2/view/segment/nojs';
import { edited } from '../../lib/v2/view/segment/test-helpers';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = '';
});
const mount = (el: React.ReactElement) => {
  const host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root!.render(el));
  return host;
};
const css = (file: string) =>
  readFileSync(join(process.cwd(), 'components', 'v2', 'screens', 'segment', file), 'utf8');

describe('Readable without JavaScript, operated', () => {
  it('makes each row’s status a button that names its page, and shows the selected page’s two responses', () => {
    const host = mount(<NoJsScreen data={SEGMENT_PREVIEWS.nojs('bad-site')} />);
    const rows = [...host.querySelectorAll<HTMLButtonElement>('[data-v2-row]')];
    expect(rows).toHaveLength(5);
    for (const r of rows) {
      expect(r.type).toBe('button');
      expect(r.textContent).toMatch(/^\/[\w/-]*: /);
    }
    const band = host.querySelector('[data-v2-evidence-band]')!;
    expect(band.getAttribute('aria-live')).toBeNull();
    expect(band.textContent).toContain('Evidence · /products/ridge-2p · 02:33:41 UTC');
    const home = rows[0]!;
    act(() => home.click());
    expect(home.getAttribute('aria-pressed')).toBe('true');
    expect(band.textContent).toBe(
      'This record holds 8 of the 408 responses the audit kept, and this page’s are not among them.',
    );
  });

  it('offers no rows to compare when the record holds no measured page, and says so', () => {
    const host = mount(<NoJsScreen data={SEGMENT_PREVIEWS.nojs('challenged')} />);
    expect(host.querySelectorAll('[data-v2-row]')).toHaveLength(0);
    expect(host.querySelector('[data-v2-evidence-band]')).toBeNull();
    expect(host.textContent).toContain('0 of the 12 measured pages are in this record.');
    expect(host.textContent).not.toContain('Select a row');
  });

  it('brings a cell reached by keyboard fully into view in its scrolling table', () => {
    const seen: Element[] = [];
    const real = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = function (this: Element) {
      seen.push(this);
    };
    try {
      const host = mount(<NoJsScreen data={SEGMENT_PREVIEWS.nojs('bad-site')} />);
      const cell = host.querySelector<HTMLButtonElement>('button[data-v2-row]')!;
      act(() => cell.focus());
      expect(seen).toContain(cell);
    } finally {
      Element.prototype.scrollIntoView = real;
    }
  });

  it('draws a visible focus ring on a row’s button', () => {
    expect(css('NoJsScreen.module.css')).toMatch(
      /\.select:focus-visible\s*\{[^}]*outline:\s*2px solid var\(--v2-fg\)/,
    );
  });
});

describe('Content, operated', () => {
  it('shows, for the selected cell, the failing pages in the record and the first words of one', () => {
    const host = mount(<ContentScreen data={SEGMENT_PREVIEWS.content('bad-site')} />);
    const band = () => host.querySelector('[data-v2-evidence-band]')!;
    expect(band().getAttribute('aria-live')).toBeNull();
    expect(band().textContent).toContain('/products/ridge-2p');
    expect(band().textContent).toContain('/products/alpine-stove');
    const blogAuthors = host.querySelector<HTMLButtonElement>(
      '[data-v2-cell="author_and_date|/blog/{slug}"]',
    )!;
    expect(blogAuthors.textContent).toMatch(/^blog, Author and date visible: /);
    act(() => blogAuthors.click());
    expect(blogAuthors.getAttribute('aria-pressed')).toBe('true');
    expect(band().textContent).toBe(
      'This record holds 16 of the 214 pages of this audit, and none of them fails this check here.',
    );
  });

  it('draws a visible focus ring on a cell', () => {
    expect(css('ContentScreen.module.css')).toMatch(
      /\.select:focus-visible\s*\{[^}]*outline:\s*2px solid var\(--v2-fg\)/,
    );
  });
});

describe('the selectable rows and cells point at the band they fill', () => {
  let root: Root | null = null;
  afterEach(() => {
    act(() => root?.unmount());
    root = null;
    document.body.innerHTML = '';
  });

  it.each([
    ['nojs', 'button[data-v2-row]', 'nojs-evidence'],
    ['content', 'button[data-v2-cell]', 'content-evidence'],
  ] as const)('%s', (segment, selector, band) => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    act(() =>
      root!.render(
        segment === 'nojs' ? (
          <NoJsScreen data={SEGMENT_PREVIEWS.nojs('bad-site')} />
        ) : (
          <ContentScreen data={SEGMENT_PREVIEWS.content('bad-site')} />
        ),
      ),
    );
    const buttons = [...host.querySelectorAll(selector)];
    expect(buttons.length).toBeGreaterThan(0);
    for (const b of buttons) expect(b.getAttribute('aria-controls')).toBe(band);
    expect(host.querySelector(`#${band}`)).not.toBeNull();
  });
});

/**
 * The production checks read on 5 Dec 2026 held the server's responses and no browser text
 * (finding f-nojs-kept-no-response). Each case's sentence is said once: the status line announces
 * the selection and the panel says what the record holds.
 */
describe('Readable without JavaScript, a check that keeps no browser text', () => {
  const RIDGE = '/products/ridge-2p';
  const production = (keepControl: boolean) => {
    const { d, id } = edited('bad-site', (c, data) => {
      data.access_tests = data.access_tests.filter(
        (t) =>
          t.check_id !== c.id ||
          (t.source_ip_class !== 'browser_rendering' &&
            (keepControl || t.identity_role !== 'control')),
      );
      data.withheld = data.withheld.filter((w) => w.check_id !== c.id);
    });
    return mount(<NoJsScreen data={nojsView(d, id, { asFirstSeen: true })} />);
  };
  const occurrences = (text: string, of: string) => text.split(of).length - 1;
  // The table's own status line: since the fixes moved above the table (d1/092), a copy button's
  // live region comes first on the page, so the line is read inside the evidence band's panel.
  const status = (host: HTMLElement) =>
    host
      .querySelector('[data-v2-evidence-band]')!
      .closest('section')!
      .querySelector('[role="status"]')!.textContent;

  it('shows what the server sent, and the browser’s count in one sentence, said once', () => {
    const host = production(true);
    const band = host.querySelector('[data-v2-evidence-band]')!;
    expect(status(host)).toBe(`${RIDGE}: the comparison is below`);
    expect(band.querySelector('[aria-label="What the server sent"]')!.textContent).toBe(
      '<title>Ridge 2P Tent – Example Outfitter</title>\n\n134 words.',
    );
    expect(band.querySelector('[aria-label="What a browser shows"]')).toBeNull();
    const note =
      'A browser showed 1,120 words; the audit counted them but does not keep a browser’s text.';
    expect(occurrences(host.textContent!, note)).toBe(1);
    expect(host.textContent).not.toContain('kept no response');
  });

  it('says once that no response was kept for a page with neither', () => {
    const host = production(false);
    const ridge = host.querySelector<HTMLButtonElement>(
      `[data-v2-row="https://example-outfitter.com${RIDGE}"]`,
    )!;
    act(() => ridge.click());
    const sentence = 'The audit kept no response for this page.';
    expect(status(host)).toBe(`${RIDGE}: the comparison is below`);
    expect(host.querySelector('[data-v2-evidence-band]')!.textContent).toBe(sentence);
    expect(occurrences(host.textContent!, sentence)).toBe(1);
  });

  it('still shows both sides from a record that holds the browser’s response', () => {
    const host = mount(<NoJsScreen data={SEGMENT_PREVIEWS.nojs('bad-site')} />);
    const band = host.querySelector('[data-v2-evidence-band]')!;
    expect(band.querySelector('[aria-label="What a browser shows"]')!.textContent).toBe(
      'Ridge 2P Tent · $329 Two-person, three-season backpacking tent.\n\n1,120 words.',
    );
    expect(band.textContent).not.toContain('does not keep a browser’s text');
  });
});
