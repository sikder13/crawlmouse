/** The candidate checks: measured for Quotable, run by nothing in the pipeline, never scored. */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ContentCheckSchema } from '@crawlmouse/types/v2';
import { CANDIDATE_CHECKS, headingOrder, readOutline } from './candidates.js';
import { CONTENT_CHECKS } from './checks.js';

const page = (body: string) => `<!doctype html><html><head></head><body>${body}</body></html>`;
const prose = `<p>${Array.from({ length: 40 }, (_, i) => `word${i}`).join(' ')}.</p>`;
const verdict = (body: string) => headingOrder(readOutline(page(body)));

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
    ['h1 h2 h3 h4 then back to h2', `<h1>T</h1><h2>A</h2><h3>B</h3><h4>C</h4><h2>D</h2>`],
    [
      'a heading before the H1 that is not deeper than one step',
      `<h2>Offer</h2><h1>T</h1><h2>A</h2>`,
    ],
    ['upper-case tags and attributes', `<H1 class="x">T</H1><H2 id="a">A</H2><H3>B</H3>`],
    [
      'chrome holds the skipped level',
      `<h1>T</h1><h2>A</h2><footer><h4>Contact</h4></footer><h3>B</h3>`,
    ],
  ])('passes: %s', (_, body) => {
    expect(verdict(body)).toBe('pass');
  });

  it.each([
    ['h1 then h3', `<h1>T</h1>${prose}<h3>A</h3><h3>B</h3>`],
    ['h2 then h4', `<h1>T</h1><h2>A</h2><h4>B</h4>`],
    ['a skip deep in the page', `<h1>T</h1><h2>A</h2><h3>B</h3><h2>C</h2><h4>D</h4>`],
    ['two H1s', `<h1>T</h1><h2>A</h2><h1>U</h1><h2>B</h2>`],
    ['no H1', `<h2>A</h2><h3>B</h3>`],
    ['upper-case tags with a skip', `<H1>T</H1><H4>A</H4>`],
  ])('fails: %s', (_, body) => {
    expect(verdict(body)).toBe('fail');
  });

  it('does not apply to a page with fewer than two headings: there is no order to judge', () => {
    expect(verdict(`<h1>T</h1>${prose}`)).toBe('not_applicable');
    expect(verdict(prose)).toBe('not_applicable');
    expect(verdict(`<h1>T</h1><footer><h3>x</h3></footer>`)).toBe('not_applicable');
  });

  it('a page served for JavaScript to fill in is unread, as the content checks read it', () => {
    const shell = `<div id="root"></div><script src="/app.js"></script>`;
    expect(readOutline(page(shell))).toBeNull();
    expect(headingOrder(null)).toBe('unread');
  });
});

describe('a candidate stays out of the product until it is measured and ruled on', () => {
  it('is unscored, and is not a content check the contract, the database or the pipeline knows', () => {
    for (const [name, def] of Object.entries(CANDIDATE_CHECKS)) {
      expect(def.scored, name).toBe(false);
      expect(Object.hasOwn(CONTENT_CHECKS, name), name).toBe(false);
      expect(ContentCheckSchema.safeParse(name).success, name).toBe(false);
    }
    expect(Object.keys(CANDIDATE_CHECKS)).toEqual(['heading_order']);
  });

  it('no source outside this module and its test imports it: engine, worker, web app, Inngest', () => {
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
        !/content[\\/]candidates(\.test)?\.ts$/.test(f) &&
        /from\s+['"][^'"]*\/candidates(\.js)?['"]|import\(\s*['"][^'"]*\/candidates(\.js)?['"]/.test(
          readFileSync(f, 'utf8'),
        ),
    );
    expect(importers).toEqual([]);
  });
});
