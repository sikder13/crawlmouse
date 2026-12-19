/**
 * The free checks on the v2 design (v2r D2, build 1): `/check/gptbot`, `/check/javascript`,
 * `/check/robots-ai` and `/ai-readiness-checker`, drawn to D2's `v2-tools.html`. A restyle only:
 * every word, title and heading stays as it was. `public-pages.test.tsx` holds the check pages'
 * metadata, h1 and single orange button; `kept-pages.test.tsx` holds the checker's words equal to
 * v1's. This file holds what the restyle adds: which parts carry the design's classes, and the
 * design's values in the stylesheets, read from the files so a changed value fails here.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ReactElement } from 'react';
import { JSDOM } from 'jsdom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CHECK_QUESTIONS } from '../../lib/v2/copy/check-pages';

beforeEach(() => vi.stubEnv('V2_CHECKS_PUBLIC', '1'));
afterEach(() => vi.unstubAllEnvs());

const css = (path: string) => readFileSync(join(__dirname, '../..', path), 'utf8');

/** The declarations of the first rule whose selector list is exactly `selector`, in `scope`. */
function rule(sheet: string, selector: string, scope = ''): Record<string, string> {
  let text = sheet;
  if (scope) {
    // The block that opens with `scope`, to its matching brace, and nothing after it.
    const at = sheet.indexOf(scope);
    expect(at, `${scope} is in the stylesheet`).toBeGreaterThanOrEqual(0);
    const open = sheet.indexOf('{', at);
    let depth = 0;
    let end = open;
    for (; end < sheet.length; end++) {
      if (sheet[end] === '{') depth++;
      else if (sheet[end] === '}' && --depth === 0) break;
    }
    text = sheet.slice(open + 1, end);
  }
  const esc = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+');
  const m = new RegExp(`(?:^|[}\\n])\\s*${esc}\\s*\\{([^}]*)\\}`).exec(text);
  expect(m, `a rule for "${selector}"${scope ? ` after ${scope}` : ''}`).not.toBeNull();
  return Object.fromEntries(
    m![1]!
      .split(';')
      .map((d) => d.trim())
      .filter(Boolean)
      .map((d) => [d.slice(0, d.indexOf(':')).trim(), d.slice(d.indexOf(':') + 1).trim()]),
  );
}

/** A CSS-module class by its local name, however the test build stamps it (`_top_1a2b3`). */
const mod = (name: string) => new RegExp(`(^|[\\s_])${name}(_|\\s|$)`);

const PHONE = '@media (max-width: 560px)';

describe('the /check pages on the design', () => {
  const load = () => import('../../app/check/[question]/page');
  const docOf = async (q: string) => {
    const { default: Page } = await load();
    const markup = renderToStaticMarkup(
      (await Page({ params: Promise.resolve({ question: q }) })) as ReactElement,
    );
    return new JSDOM(markup).window.document;
  };

  it.each(CHECK_QUESTIONS)(
    '/check/%s marks its parts with the check page’s own classes',
    async (q) => {
      const doc = await docOf(q);
      const top = doc.querySelector('[data-v2-check-top]');
      expect(top).not.toBeNull();
      expect(top!.className).toMatch(mod('top'));
      // The top holds the h1, the line, the form and the limits line, in that order.
      expect([...top!.children].map((el) => el.tagName)).toEqual(['H1', 'P', 'FORM', 'P']);
      expect(top!.querySelector('form')!.className).toMatch(mod('form'));
      expect(top!.lastElementChild!.className).toMatch(mod('limits'));
      const body = doc.querySelector('[data-v2-check-body]');
      expect(body!.className).toMatch(mod('body'));
      // Only /check/gptbot has a table today; any table sits in the card.
      const tables = [...body!.querySelectorAll('table')];
      if (q === 'gptbot') expect(tables).toHaveLength(1);
      for (const t of tables) expect(t.closest('[class*="crawlerTable"]')).not.toBeNull();
      // The closing card is the Card primitive, which takes no data attributes: its section is marked.
      const closing = doc.querySelector('[data-v2-check-closing] > [data-v2-card="sunken"]');
      expect(closing!.className).toMatch(mod('closingCard'));
      expect(closing!.querySelector('form')!.className).toMatch(mod('form'));
      // Still one orange button: the closing form's is neutral.
      expect(closing!.querySelector('[data-v2-primary]')).toBeNull();
    },
    60_000,
  );

  const sheet = () => css('components/v2/screens/check/CheckPageScreen.module.css');

  it('draws the top left-aligned at the design’s sizes', () => {
    expect(rule(sheet(), '.top')).toMatchObject({
      'text-align': 'left',
      'align-items': 'flex-start',
    });
    expect(rule(sheet(), '.top h1')).toMatchObject({ 'font-size': '46px', 'line-height': '1.06' });
    expect(rule(sheet(), '.top .line')).toMatchObject({ 'font-size': '19px', 'max-width': '60ch' });
    expect(rule(sheet(), '.form')).toMatchObject({ 'max-width': '640px', 'margin-top': '28px' });
    expect(rule(sheet(), '.form input')).toMatchObject({ height: '52px', 'font-size': '16px' });
    expect(rule(sheet(), '.form button')).toMatchObject({
      'min-height': '52px',
      'font-size': '16px',
    });
    expect(rule(sheet(), '.limits')).toMatchObject({
      'font-family': 'var(--v2-font-mono)',
      'font-size': '13px',
      'max-width': '640px',
    });
  });

  it('draws the body and the closing card at the design’s sizes', () => {
    expect(rule(sheet(), '.body h2')).toMatchObject({ 'font-size': '30px', 'max-width': '30ch' });
    expect(rule(sheet(), '.body p')).toMatchObject({
      'font-size': '17px',
      'line-height': '1.7',
      'max-width': '68ch',
    });
    expect(rule(sheet(), '.end .closingCard')).toMatchObject({
      'text-align': 'left',
      padding: '32px',
    });
    expect(rule(sheet(), '.closingCard h2')).toMatchObject({ 'font-size': '26px' });
  });

  it('keeps the crawler table’s columns, scrolling inside its card, the crawler tokens in mono', () => {
    expect(rule(sheet(), '.body .crawlerTable table')).toMatchObject({ 'min-width': '560px' });
    expect(rule(sheet(), '.body .crawlerTable thead th')).toMatchObject({
      'font-family': 'var(--v2-font-mono)',
      'font-size': '12px',
    });
    expect(rule(sheet(), '.body .crawlerTable thead th')['text-transform']).toBeUndefined();
    expect(rule(sheet(), '.body .crawlerTable tbody th')).toMatchObject({
      'font-family': 'var(--v2-font-mono)',
      'font-size': '14px',
      color: 'var(--v2-fg)',
      'white-space': 'nowrap',
    });
  });

  it('on a phone: a 32px title, the button full width, the closing card tighter', () => {
    expect(rule(sheet(), '.top h1', PHONE)).toMatchObject({ 'font-size': '32px' });
    expect(rule(sheet(), '.form', PHONE)).toMatchObject({ 'flex-direction': 'column' });
    expect(rule(sheet(), '.form button', PHONE)).toMatchObject({ width: '100%' });
    expect(rule(sheet(), '.end .closingCard', PHONE)).toMatchObject({ padding: '20px 18px' });
  });
});

describe('/ai-readiness-checker on the design', () => {
  const docOf = async () => {
    const { default: Page } = await import('../../app/(v2-kept)/v2-kept/ai-readiness-checker/page');
    return new JSDOM(renderToStaticMarkup(Page() as ReactElement)).window.document;
  };

  it('is the native checker screen, directly under the shell, with v2’s form', async () => {
    const doc = await docOf();
    const content = doc.querySelector(
      '[data-v2-checker-frame] > [data-v2-shell] > [data-v2-checker]',
    );
    expect(content).not.toBeNull();
    expect(content!.hasAttribute('data-v2-native')).toBe(true);
    expect(content!.className).toMatch(mod('checker'));
    expect(doc.querySelector('[data-v1-content]')).toBeNull();
    expect(doc.querySelector('[data-v2-kept]')).toBeNull();
    expect(doc.querySelectorAll('h1')).toHaveLength(1);
    expect(doc.querySelectorAll('main')).toHaveLength(1);
    expect(doc.querySelectorAll('[data-v2-primary]')).toHaveLength(1);
    expect(doc.querySelector('form[aria-label="Start an audit"] input[name="url"]')).not.toBeNull();
    expect(doc.querySelector('h1')!.className).toMatch(mod('title'));
    expect(doc.querySelector('ol')!.className).toMatch(mod('steps'));
    expect(doc.querySelector('dl')!.className).toMatch(mod('faq'));
  }, 60_000);

  const sheet = () => css('components/v2/screens/ai-readiness/AiReadinessCheckerScreen.module.css');

  it('draws the top as the /check pages’ top', () => {
    expect(rule(sheet(), '.top')).toMatchObject({ 'max-width': '760px' });
    expect(rule(sheet(), '.title')).toMatchObject({
      'font-size': '46px',
      'line-height': '1.06',
      'font-weight': '600',
      'letter-spacing': '-0.02em',
    });
    expect(rule(sheet(), '.form')).toMatchObject({ 'max-width': '640px' });
    expect(rule(sheet(), '.form input')).toMatchObject({ height: '52px' });
    expect(rule(sheet(), '.form button')).toMatchObject({ 'min-height': '52px' });
  });

  it('draws How it works as three numbered cards in a row, one column under 880px', () => {
    expect(rule(sheet(), '.steps')).toMatchObject({
      display: 'grid',
      'grid-template-columns': 'repeat(3, minmax(0, 1fr))',
      'list-style': 'none',
    });
    expect(rule(sheet(), '.steps > li::before')).toMatchObject({
      content: 'counter(step)',
      width: '28px',
      height: '28px',
    });
    expect(rule(sheet(), '.steps', '@media (max-width: 879px)')).toMatchObject({
      'grid-template-columns': 'minmax(0, 1fr)',
    });
  });

  it('draws the questions as a ruled list at reading width', () => {
    expect(rule(sheet(), '.faq')).toMatchObject({ 'max-width': '68ch' });
    expect(rule(sheet(), '.faq dt')).toMatchObject({ 'font-size': '18px' });
    expect(rule(sheet(), '.faq dd')).toMatchObject({
      'font-size': '16px',
      'line-height': '1.65',
    });
  });

  it('prints dark text on white without the shell’s header and footer, whatever the theme', () => {
    const print = rule(sheet(), '.frame > [data-v2-shell]', '@media print');
    expect(print).toMatchObject({
      background: 'Canvas !important',
      'color-scheme': 'light !important',
    });
    expect(
      rule(
        sheet(),
        '.frame > [data-v2-shell] > header,\n  .frame > [data-v2-shell] > [data-v2-footer]',
        '@media print',
      ),
    ).toMatchObject({ display: 'none' });
    expect(rule(sheet(), '.checker,\n  .checker *', '@media print')).toMatchObject({
      color: 'CanvasText !important',
    });
  });

  it('narrows the gutter where the product wrap does', () => {
    expect(rule(sheet(), '.main', '@media (max-width: 760px)')).toMatchObject({
      'padding-left': 'var(--v2-gutter-phone)',
    });
  });

  it('on a phone: a 32px title and the button full width', () => {
    expect(rule(sheet(), '.title', PHONE)).toMatchObject({ 'font-size': '32px' });
    expect(rule(sheet(), '.form button', PHONE)).toMatchObject({ width: '100%' });
  });
});

describe('the file, section by section (note 026.2)', () => {
  it('balances the titles and section heads, as the design does', () => {
    const check = css('components/v2/screens/check/CheckPageScreen.module.css');
    const checker = css('components/v2/screens/ai-readiness/AiReadinessCheckerScreen.module.css');
    expect(rule(check, '.page h1,\n.page h2')).toMatchObject({ 'text-wrap': 'balance' });
    expect(rule(checker, '.title')).toMatchObject({ 'text-wrap': 'balance' });
    expect(rule(checker, '.heading')).toMatchObject({ 'text-wrap': 'balance' });
  });
});
