/**
 * RC-08: the legal pages on the v2 design, drawn natively since issue #425
 * (`components/v2/screens/legal`); `kept-pages.test.tsx` holds their words, headings and links
 * equal to v1's page's.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ReactElement } from 'react';
import { JSDOM } from 'jsdom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const PAGES = [
  ['/privacy', () => import('../../app/(v2-kept)/v2-kept/privacy/page')],
  ['/terms', () => import('../../app/(v2-kept)/v2-kept/terms/page')],
  ['/aup', () => import('../../app/(v2-kept)/v2-kept/aup/page')],
  ['/subprocessors', () => import('../../app/(v2-kept)/v2-kept/subprocessors/page')],
  ['/takedown', () => import('../../app/(v2-kept)/v2-kept/takedown/page')],
  ['/bot', () => import('../../app/(v2-kept)/v2-kept/bot/page')],
] as const;

beforeEach(() => vi.stubEnv('V2_CHECKS_PUBLIC', '1'));
afterEach(() => vi.unstubAllEnvs());

const docOf = async (load: (typeof PAGES)[number][1]) => {
  const { default: Page } = await load();
  return new JSDOM(renderToStaticMarkup(Page() as ReactElement)).window.document;
};

describe.each(PAGES)('%s on v2', (_path, load) => {
  it('is in the v2 shell and is no longer a kept v1 body', async () => {
    const doc = await docOf(load);
    expect(doc.querySelector('[data-v2-shell] > [data-v2-legal][data-v2-native]')).not.toBeNull();
    expect(doc.querySelector('[data-v2-kept]')).toBeNull();
    expect(doc.querySelector('[data-v1-content]')).toBeNull();
    expect(doc.querySelectorAll('h1')).toHaveLength(1);
    expect(doc.querySelectorAll('main')).toHaveLength(1);
    expect(doc.querySelector('[data-v2-shell] > footer')).not.toBeNull();
  }, 60_000);
});

describe('what the visual harness draws', () => {
  it.each(['takedown', 'privacy', 'terms', 'aup', 'subprocessors', 'bot'])(
    'the %s preview is the page on the v2 design',
    async (key) => {
      const { KEPT_RENDERS } =
        await import('../../app/(v2-preview)/kept-preview/_lib/kept-renders');
      const html = renderToStaticMarkup((await KEPT_RENDERS[key]!()) as ReactElement);
      expect(html).toContain('data-v2-legal=""');
      expect(html).not.toContain('data-v2-kept');
    },
    60_000,
  );
});

describe('printing a legal page', () => {
  const css = readFileSync(
    join(__dirname, '../../components/v2/screens/legal/LongformScreen.module.css'),
    'utf8',
  );
  // The print block runs to the end of the file: the page's own sizes live in longform.module.css.
  const print = css.slice(css.indexOf('@media print'));

  it('hides the header, the footer and the contents, and prints dark text on paper', () => {
    expect(css.indexOf('@media print')).toBeGreaterThan(-1);
    expect(print).toMatch(/\.frame > \[data-v2-shell\] > header/);
    expect(print).toMatch(/\.frame > \[data-v2-shell\] > \[data-v2-footer\]/);
    expect(print).toMatch(/\.legal \[data-v2-contents\]/);
    expect(print).toMatch(/display:\s*none/);
    expect(print).toMatch(
      /\.legal \*,[^{]*\{[^}]*[\s;{]color: CanvasText !important;[^}]*background: transparent !important/,
    );
    expect(print).toMatch(/\.frame > \[data-v2-shell\] \{[^}]*background: Canvas !important/);
    expect(print).toMatch(/\.frame > \[data-v2-shell\] \{[^}]*color-scheme: light !important/);
    expect(print).toMatch(/\.legal input::placeholder/);
  });

  it('writes no colour of its own: no raw hex in the file (rule: colours come from tokens.css)', () => {
    expect(css).not.toMatch(/#[0-9a-f]{3,8}\b/i);
  });

  it('those selectors name what the page draws', async () => {
    const doc = await docOf(PAGES[1][1]);
    // The print rules select `.frame`, so the frame must carry that class.
    expect(doc.querySelector('[data-v2-legal-frame]')?.className).toMatch(/frame/);
    expect(doc.querySelectorAll('[data-v2-legal-frame] > [data-v2-shell] > header')).toHaveLength(
      1,
    );
    expect(
      doc.querySelectorAll('[data-v2-legal-frame] > [data-v2-shell] > [data-v2-footer]'),
    ).toHaveLength(1);
  }, 60_000);
});

// Train 1's image run, /bot at 390: every box after the first had 36px above its heading. The phone
// rule `.body h2 { margin-top: 36px }` came later in the file than `.box h2 { margin-top: 0 }` at the
// same specificity, so it won for each box but the first (whose rule is more specific).
describe('a box’s heading sits at the top of its box, at every width', () => {
  const css = readFileSync(
    join(__dirname, '..', '..', 'components', 'v2', 'longform', 'longform.module.css'),
    'utf8',
  ).replace(/\/\*[\s\S]*?\*\//g, '');
  /** Each rule, top level and inside @media alike, in file order: its selectors and declarations. */
  const rules = [...css.matchAll(/([^{}@]+)\{([^{}]*)\}/g)].map((m, order) => ({
    order,
    selectors: m[1]!.split(',').map((s) => s.trim().replace(/\s+/g, ' ')),
    body: m[2]!,
  }));
  /** Specificity as [ids, classes, elements], enough for this file's selectors. */
  const spec = (sel: string): [number, number, number] => [
    (sel.match(/#/g) ?? []).length,
    (sel.match(/\.[\w-]+|:(?!:)[\w-]+(?!\()|\[[^\]]+\]/g) ?? []).length,
    (sel.match(/(^|[\s>+~])[a-z][\w-]*/gi) ?? []).length,
  ];
  const beats = (a: { s: number[]; order: number }, b: { s: number[]; order: number }) => {
    for (let i = 0; i < 3; i++) if (a.s[i] !== b.s[i]) return a.s[i]! > b.s[i]!;
    return a.order > b.order;
  };
  const marginTop = (body: string) => /margin(-top)?\s*:/.test(body);
  const zeroTop = (body: string) =>
    /margin-top\s*:\s*0\s*;/.test(body) || /margin\s*:\s*0(\s|;)/.test(body);
  const h2Rules = rules.flatMap((r) =>
    r.selectors
      .filter((s) => /(^|\s)h2$/.test(s) && marginTop(r.body))
      .map((s) => ({ sel: s, s: spec(s), order: r.order, zero: zeroTop(r.body) })),
  );

  it('reads the rules it compares', () => {
    expect(h2Rules.filter((r) => r.zero && r.sel.includes('.box')).length).toBeGreaterThan(0);
    expect(h2Rules.filter((r) => !r.zero && r.sel === '.body h2').length).toBeGreaterThanOrEqual(2);
  });

  it('the box’s zero outranks each rule that sets an h2’s top margin', () => {
    const boxZero = h2Rules.filter((r) => r.zero && /^\.body \.box h2$|^\.box h2$/.test(r.sel));
    expect(boxZero.length).toBe(1);
    for (const other of h2Rules.filter((r) => !r.zero)) {
      expect(beats(boxZero[0]!, other), `${boxZero[0]!.sel} vs ${other.sel}`).toBe(true);
    }
  });
});
