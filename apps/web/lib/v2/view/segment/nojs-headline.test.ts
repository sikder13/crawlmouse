/**
 * The Without-JS headline and the Result door agree with the measured share (CTO note 062).
 *
 * The production fault (check 75e5cf02): a JavaScript shell whose one template the AI crawlers read
 * as `allowed` (the server answers 200), so no template was thin by their verdicts, and the headline
 * said "Every template ships its text without JavaScript." above "0% site-wide". The cases below vary
 * what the rule keys on: the site share (0, low, mixed, full), the number of templates, and whether
 * the crawlers' verdicts read a template thin.
 */
import type { Check, FixtureDataset, PageResult } from '@crawlmouse/types/v2';
import { describe, expect, it } from 'vitest';
import { resultView } from '../result';
import { nojsView } from './nojs';
import { edited } from './test-helpers';

type JsText = NonNullable<PageResult['without_js']>;
type Row = { key: string; share: number; state: JsText['state'] };

const HOME = '/';
const PRODUCTS = '/products/{slug}';

/** Every per-template list in the check (crawlers, content, …) cut to the homepage's entry. */
function keepHomeOnly(node: unknown): void {
  if (Array.isArray(node)) {
    node.forEach(keepHomeOnly);
    return;
  }
  if (node === null || typeof node !== 'object') return;
  const o = node as Record<string, unknown>;
  for (const [k, v] of Object.entries(o)) {
    if (k === 'by_template' && Array.isArray(v)) {
      o[k] = v.filter((t: { template_key: string }) => t.template_key === HOME);
    }
    keepHomeOnly(o[k]);
  }
}

/**
 * The clean site's first audit, made to hold `rows` as its measured pages (one per template key,
 * the homepage's or a product page's), `share` as the site's, and, for each key in `thinByCrawlers`,
 * every AI crawler reading that template thin. `only` keeps one template, the homepage.
 */
function shaped({
  share,
  rows,
  thinByCrawlers = [],
  only = false,
}: {
  share: number;
  rows: Row[];
  thinByCrawlers?: string[];
  only?: boolean;
}) {
  return edited('clean-site', (c: Check, d: FixtureDataset) => {
    c.without_js = { site_text_share: share };
    if (only) {
      c.coverage!.templates = c.coverage!.templates.filter((t) => t.template_key === HOME);
      keepHomeOnly(c);
      d.page_results = d.page_results.filter((p) => p.check_id !== c.id || p.template_key === HOME);
    }
    for (const x of c.crawlers.filter((k) => k.group !== 'search_engine')) {
      x.by_template = x.by_template.map((t) =>
        thinByCrawlers.includes(t.template_key) ? { ...t, verdict: 'allowed_thin' } : t,
      );
    }
    const mine = d.page_results.filter((p) => p.check_id === c.id && p.sampled && p.without_js);
    for (const p of mine) {
      const row = rows.find((r) => r.key === p.template_key);
      if (!row) {
        p.without_js = null;
        continue;
      }
      const rendered = 28;
      p.without_js = {
        raw_words: Math.round(rendered * row.share),
        rendered_words: rendered,
        text_share: row.share,
        state: row.state,
      };
    }
  });
}

function screens(s: ReturnType<typeof shaped>) {
  const nojs = nojsView(s.d, s.id);
  const result = resultView(s.d, s.id, { map: { nodes: [], positions: {} } });
  return { title: nojs.headline.title, door: result.doors[1]!.body, first: result.first };
}

const EVERY = /every template ships its text/i;

describe('the Without-JS headline and door: the production shape', () => {
  it('names the one template when its page is an empty shell and the crawlers read it as allowed', () => {
    const s = screens(
      shaped({ share: 0, rows: [{ key: HOME, share: 0, state: 'empty_shell' }], only: true }),
    );
    expect(s.title).toBe('Your home template keeps 0% of its text without JavaScript.');
    expect(s.door).toBe('Your home template keeps 0% of its text without JavaScript.');
    expect(s.title).not.toMatch(EVERY);
    expect(s.door).not.toMatch(EVERY);
    expect(JSON.stringify(s.first)).not.toMatch(EVERY);
  });
});

describe('the Without-JS headline and door, over share, templates and the crawlers’ verdicts', () => {
  it('share 0, several templates, crawlers not thin: names every measured template', () => {
    const s = screens(
      shaped({
        share: 0,
        rows: [
          { key: HOME, share: 0, state: 'empty_shell' },
          { key: PRODUCTS, share: 0, state: 'empty_shell' },
        ],
      }),
    );
    expect(s.title).toBe(
      'Your home and product templates keep 0% of their text without JavaScript.',
    );
    expect(s.door).toBe(
      'Your home and product templates keep 0% of their text without JavaScript. Journal is fine.',
    );
  });

  it('share 0.3, one template, crawlers not thin: names it from its partial page', () => {
    const s = screens(
      shaped({ share: 0.3, rows: [{ key: HOME, share: 0.3, state: 'partial' }], only: true }),
    );
    expect(s.title).toBe('Your home template keeps 30% of its text without JavaScript.');
    expect(s.door).toBe('Your home template keeps 30% of its text without JavaScript.');
  });

  it('share 0.3, several templates, crawlers not thin: names both partial templates', () => {
    const s = screens(
      shaped({
        share: 0.3,
        rows: [
          { key: HOME, share: 0.31, state: 'partial' },
          { key: PRODUCTS, share: 0.3, state: 'partial' },
        ],
      }),
    );
    expect(s.title).toBe(
      'Your home and product templates keep 30–31% of their text without JavaScript.',
    );
    expect(s.door).not.toMatch(EVERY);
    expect(s.door).toMatch(/^Your home and product templates keep 30–31%/);
  });

  it('mixed, crawlers not thin: names the thin template and says the full one is fine', () => {
    const s = screens(
      shaped({
        share: 0.5,
        rows: [
          { key: HOME, share: 0.99, state: 'readable' },
          { key: PRODUCTS, share: 0.1, state: 'empty_shell' },
        ],
      }),
    );
    expect(s.title).toBe('Your product template keeps 10% of its text without JavaScript.');
    expect(s.door).toBe(
      'Your product template keeps 10% of its text without JavaScript. Homepage and journal are fine.',
    );
  });

  it('mixed, crawlers thin on the same template: keeps the verdicts’ door sentence', () => {
    const s = screens(
      shaped({
        share: 0.5,
        rows: [
          { key: HOME, share: 0.99, state: 'readable' },
          { key: PRODUCTS, share: 0.1, state: 'empty_shell' },
        ],
        thinByCrawlers: [PRODUCTS],
      }),
    );
    expect(s.title).toBe('Your product template keeps 10% of its text without JavaScript.');
    expect(s.door).toMatch(/^The product template renders client-side/);
  });

  it('share 0, crawlers thin on a template with no measured page: names both sources', () => {
    const s = screens(
      shaped({
        share: 0,
        rows: [{ key: HOME, share: 0, state: 'empty_shell' }],
        thinByCrawlers: ['/journal/{slug}'],
      }),
    );
    expect(s.title).toBe(
      'Your home and journal templates keep 0% of their text without JavaScript.',
    );
    expect(s.door).not.toMatch(EVERY);
  });

  it('under the readable share with no template to name: says the share, not every template', () => {
    const s = screens(
      shaped({
        share: 0.85,
        rows: [
          { key: HOME, share: 0.9, state: 'readable' },
          { key: PRODUCTS, share: 0.82, state: 'readable' },
        ],
      }),
    );
    expect(s.title).toBe('85% of the text is in the HTML before JavaScript runs.');
    expect(s.door).toBe('85% of the text is in the HTML before JavaScript runs.');
    expect(JSON.stringify(s.first)).not.toMatch(EVERY);
  });

  it('full share, one template, crawlers not thin: every template ships its text', () => {
    const s = screens(
      shaped({ share: 1, rows: [{ key: HOME, share: 1, state: 'readable' }], only: true }),
    );
    expect(s.title).toBe('Every template ships its text without JavaScript.');
    expect(s.door).toBe(
      'Every template ships its text: 100% of what a browser shows is there without JavaScript.',
    );
  });

  it('full share, several templates, crawlers not thin: every template ships its text', () => {
    const s = screens(
      shaped({
        share: 1,
        rows: [
          { key: HOME, share: 1, state: 'readable' },
          { key: PRODUCTS, share: 1, state: 'readable' },
        ],
      }),
    );
    expect(s.title).toBe('Every template ships its text without JavaScript.');
    expect(s.door).toMatch(/^Every template ships its text: 100%/);
    expect(JSON.stringify(s.first)).toMatch(EVERY);
  });

  it('full share, crawlers thin on a template: names it, never every template', () => {
    const s = screens(
      shaped({
        share: 1,
        rows: [
          { key: HOME, share: 1, state: 'readable' },
          { key: PRODUCTS, share: 1, state: 'readable' },
        ],
        thinByCrawlers: [PRODUCTS],
      }),
    );
    expect(s.title).toBe('Your product template keeps 100% of its text without JavaScript.');
    expect(s.title).not.toMatch(EVERY);
    expect(s.door).not.toMatch(EVERY);
  });
});

describe('the Without-JS headline and door: the sweep', () => {
  const SHARES = [0, 0.3, 0.5, 0.85, 1] as const;
  const stateOf = (x: number): JsText['state'] =>
    x < 0.3 ? 'empty_shell' : x < 0.8 ? 'partial' : 'readable';

  for (const share of SHARES) {
    for (const only of [true, false]) {
      for (const thin of [[], [HOME]]) {
        it(`share ${share}, ${only ? 'one template' : 'several'}, crawlers ${thin.length ? 'thin' : 'not thin'}`, () => {
          const s = screens(
            shaped({
              share,
              rows: only
                ? [{ key: HOME, share, state: stateOf(share) }]
                : [
                    { key: HOME, share, state: stateOf(share) },
                    { key: PRODUCTS, share, state: stateOf(share) },
                  ],
              thinByCrawlers: thin,
              only,
            }),
          );
          const every = share >= 0.9 && !thin.length;
          for (const said of [s.title, s.door, JSON.stringify(s.first)]) {
            if (every) expect(said).toMatch(EVERY);
            else expect(said).not.toMatch(EVERY);
          }
        });
      }
    }
  }
});
