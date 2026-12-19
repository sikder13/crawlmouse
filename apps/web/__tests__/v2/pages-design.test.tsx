/**
 * Status, help, developers and agencies on the v2 design (v2r D2): `/status`, `/help` and its
 * articles, `/developers` and `/agencies`, drawn to D2's `v2-pages.html` (handoff footer-pages.md
 * §4). A restyle only: every word, title and heading stays as it was. `public-pages.test.tsx`,
 * `help.test.tsx` and `agencies-screen.test.tsx` hold the words, metadata and single orange button;
 * `kept-pages.test.tsx` holds /status's markup equal to v1's. This file holds what the restyle adds:
 * which parts carry the design's hooks, and the design's values in the stylesheets, read from the
 * files so a changed value fails here.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ReactElement } from 'react';
import { JSDOM } from 'jsdom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HELP_SLUGS } from '../../lib/v2/help/questions';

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
const NARROW = '@media (max-width: 879px)';

const docOf = (markup: string) => new JSDOM(markup).window.document;

/** The design's text pill: a dashed edge, so "coming" never rests on colour alone. */
function expectDashedPill(sheet: string, selector: string) {
  expect(rule(sheet, selector)).toMatchObject({
    height: '22px',
    padding: '0 8px',
    'border-radius': '4px',
    border: '1px dashed var(--v2-mut)',
    background: 'var(--v2-neubg)',
    color: 'var(--v2-fg2)',
    'font-size': '11.5px',
    'font-weight': '600',
  });
}

describe('/help and its articles on the design', () => {
  const sheet = () => css('components/v2/screens/help/Help.module.css');

  it('the index: the head (h1, lead) and the body (the questions, then support)', async () => {
    const { default: Page } = await import('../../app/help/page');
    const doc = docOf(renderToStaticMarkup(Page() as ReactElement));
    const main = doc.querySelector('main[data-v2-help]')!;
    expect(main.className).toMatch(mod('main'));
    const head = main.querySelector('[data-v2-help-head]')!;
    expect([...head.children].map((el) => el.tagName)).toEqual(['H1', 'P']);
    expect(head.lastElementChild!.className).toMatch(mod('lead'));
    const body = main.querySelector('[data-v2-help-body]')!;
    expect(body.className).toMatch(mod('body'));
    expect(body.firstElementChild!.tagName).toBe('UL');
    expect(body.firstElementChild!.className).toMatch(mod('index'));
    expect(body.lastElementChild!.className).toMatch(mod('more'));
    // Each row is one link, its line under it.
    for (const li of body.querySelectorAll('ul > li')) {
      expect([...li.children].map((el) => el.tagName)).toEqual(['A', 'P']);
    }
  }, 60_000);

  it.each(HELP_SLUGS)(
    '/help/%s: the crumb above the question, the answer in the body, support last',
    async (slug) => {
      const { default: Page } = await import('../../app/help/[slug]/page');
      const doc = docOf(
        renderToStaticMarkup((await Page({ params: Promise.resolve({ slug }) })) as ReactElement),
      );
      const head = doc.querySelector('main[data-v2-help] [data-v2-help-head]')!;
      expect([...head.children].map((el) => el.tagName)).toEqual(['P', 'H1']);
      expect(head.firstElementChild!.className).toMatch(mod('crumb'));
      const body = doc.querySelector('[data-v2-help-body]')!;
      expect(body.lastElementChild!.className).toMatch(mod('more'));
      for (const pre of body.querySelectorAll('pre')) expect(pre.className).toMatch(mod('code'));
      for (const h2 of body.querySelectorAll('h2')) expect(h2.className).toMatch(mod('heading'));
    },
    60_000,
  );

  it('sets the column at reading width, centred, and the head at the design’s sizes', () => {
    expect(rule(sheet(), '.main')).toMatchObject({
      'padding-top': '56px',
      'padding-bottom': '96px',
    });
    expect(rule(sheet(), '.column')).toMatchObject({ 'max-width': '68ch', margin: '0 auto' });
    expect(rule(sheet(), '.head h1')).toMatchObject({
      'font-size': '34px',
      'line-height': '1.1',
      'letter-spacing': '-0.02em',
    });
    expect(rule(sheet(), '.lead')).toMatchObject({
      'margin-top': '16px',
      'font-size': '18px',
      'line-height': '1.6',
    });
    expect(rule(sheet(), '.crumb a')).toMatchObject({
      'min-height': '32px',
      'font-size': '14px',
    });
    expect(rule(sheet(), '.body')).toMatchObject({
      'margin-top': '32px',
      'font-size': '17px',
      'line-height': '1.7',
    });
  });

  it('draws the index as rows: the question 18px in the text face, its line 15.5px', () => {
    expect(rule(sheet(), '.index li')).toMatchObject({
      position: 'relative',
      padding: '18px 0',
      'border-bottom': '1px solid var(--v2-line)',
    });
    expect(rule(sheet(), '.index a')).toMatchObject({
      display: 'block',
      'font-family': 'var(--v2-font-body)',
      'font-size': '18px',
      'font-weight': '600',
      'line-height': '1.4',
      'text-decoration': 'none',
    });
    // The row is the hit area; the focused link draws its own ring, so the keyboard walk sees it.
    expect(rule(sheet(), '.index a::after')).toMatchObject({ position: 'absolute', inset: '0' });
    expect(rule(sheet(), '.index a:focus-visible')).toMatchObject({
      outline: '2px solid var(--v2-focus)',
    });
    expect(rule(sheet(), '.index p')).toMatchObject({
      'font-size': '15.5px',
      'line-height': '1.55',
      color: 'var(--v2-fg2)',
    });
  });

  it('draws the article: section heads, code as on the long-form pages, See also and support', () => {
    expect(rule(sheet(), '.body .heading')).toMatchObject({
      margin: '44px 0 12px',
      'font-size': '24px',
      'line-height': '1.25',
    });
    expect(rule(sheet(), '.code')).toMatchObject({
      padding: '16px',
      background: 'var(--v2-s1)',
      'border-radius': '8px',
      'font-size': '14px',
      'overflow-x': 'auto',
    });
    expect(rule(sheet(), '.see,\n.more')).toMatchObject({
      margin: '32px 0 0',
      'padding-top': '20px',
      'border-top': '1px solid var(--v2-line)',
      'font-size': '15px',
    });
    expect(rule(sheet(), '.see + .more')).toMatchObject({
      'margin-top': '12px',
      'padding-top': '0',
      'border-top': '0',
    });
    expect(rule(sheet(), '.index + .more')).toMatchObject({ 'border-top': '0' });
  });

  it('on a phone: the title 28px, a 44px crumb target, the body 16.5px', () => {
    expect(rule(sheet(), '.head h1', PHONE)).toMatchObject({ 'font-size': '28px' });
    expect(rule(sheet(), '.crumb a', PHONE)).toMatchObject({ 'min-height': '44px' });
    expect(rule(sheet(), '.body', PHONE)).toMatchObject({ 'font-size': '16.5px' });
    expect(rule(sheet(), '.body .heading', PHONE)).toMatchObject({ 'font-size': '21px' });
  });

  it('marks a coming capability with the dashed pill, in the page only', () => {
    expectDashedPill(sheet(), '.main [data-v2-coming] > [data-v2-pill]');
  });
});

describe('/developers on the design', () => {
  const sheet = () => css('components/v2/screens/developers/DevelopersScreen.module.css');
  const render = async () => {
    const { default: Page } = await import('../../app/v2-developers/page');
    return docOf(renderToStaticMarkup(Page() as ReactElement));
  };

  it('the check pages’ top, then cards with a head row, then the closing card', async () => {
    const doc = await render();
    const top = doc.querySelector('[data-v2-dev-top]')!;
    expect(top.className).toMatch(mod('top'));
    expect([...top.children].map((el) => el.tagName)).toEqual(['H1', 'P', 'P']);
    const cards = doc.querySelector('[data-v2-dev-cards]')!;
    expect(cards.className).toMatch(mod('cards'));
    expect(cards.querySelectorAll('[data-v2-card]').length).toBeGreaterThanOrEqual(3);
    for (const head of cards.querySelectorAll('[class*="cardHead"]')) {
      expect(head.querySelector('h2')).not.toBeNull();
    }
    expect(cards.querySelector('pre')!.parentElement!.className).toMatch(mod('packet'));
    const closing = doc.querySelector('[data-v2-dev-closing] > [data-v2-card="sunken"]')!;
    expect(closing.className).toMatch(mod('closing'));
    expect(closing.querySelector('form')!.className).toMatch(mod('form'));
    // One orange button, the closing audit's.
    expect(doc.querySelectorAll('[data-v2-primary]')).toHaveLength(1);
    expect(closing.querySelector('[data-v2-primary]')).not.toBeNull();
    // The developer list's form, neutral.
    const list = doc.querySelector('form[aria-label="Developer updates"]')!;
    expect(list.className).toMatch(mod('listForm'));
    expect(list.querySelector('[data-v2-primary]')).toBeNull();
  }, 60_000);

  it('draws the top at the design’s sizes', () => {
    expect(rule(sheet(), '.top')).toMatchObject({ 'max-width': '760px' });
    expect(rule(sheet(), '.top h1')).toMatchObject({
      'font-size': '46px',
      'line-height': '1.06',
      'letter-spacing': '-0.025em',
    });
    expect(rule(sheet(), '.top p')).toMatchObject({
      'margin-top': '16px',
      'font-size': '19px',
      'max-width': '60ch',
    });
    expect(rule(sheet(), '.top p + p')).toMatchObject({ 'margin-top': '10px' });
  });

  it('draws the cards: head 18px 20px over a rule, the sample a mono block, the table ruled', () => {
    expect(rule(sheet(), '.cardHead')).toMatchObject({
      padding: '18px 20px',
      'border-bottom': '1px solid var(--v2-line)',
    });
    expect(rule(sheet(), '.cards h2')).toMatchObject({ 'font-size': '20px', 'line-height': '1.3' });
    expect(rule(sheet(), '.packet')).toMatchObject({
      padding: '18px 20px',
      background: 'var(--v2-s2)',
      'overflow-x': 'auto',
    });
    expect(rule(sheet(), '.packetText')).toMatchObject({
      'font-size': '13px',
      'line-height': '1.6',
      'white-space': 'pre',
    });
    expect(rule(sheet(), '.cards table td')).toMatchObject({
      padding: '13px 20px',
      'vertical-align': 'top',
    });
    expectDashedPill(sheet(), '.page span[data-v2-pill]');
  });

  it('draws the list form with the field and button at 48px, and the "!" on a refusal', () => {
    expect(rule(sheet(), '.listForm')).toMatchObject({ 'margin-top': '18px', gap: '10px' });
    expect(rule(sheet(), '.listForm input')).toMatchObject({ height: '48px' });
    expect(rule(sheet(), '.listForm button')).toMatchObject({ 'min-height': '48px' });
    // The mark is drawn, and its alternative text is empty, so the alert is not read with a "!".
    expect(rule(sheet(), '.formError::before').content).toMatch(/^(['"])!\1 \/ (['"])\2$/);
    // Empty, the message regions stay in the accessibility tree (no display: none), clipped to nothing.
    const empty = rule(sheet(), '.formError:empty,\n.formNote:empty');
    expect(empty).toMatchObject({ position: 'absolute', clip: 'rect(0, 0, 0, 0)' });
    expect(empty.display).toBeUndefined();
  });

  it('puts the closing card’s copy left and form right at 880px and wider, stacked below', () => {
    expect(rule(sheet(), '.closing')).toMatchObject({
      display: 'grid',
      'grid-template-columns': 'minmax(0, 1fr) minmax(0, 1fr)',
      padding: '28px',
    });
    expect(rule(sheet(), '.closingTitle')).toMatchObject({ 'font-size': '22px' });
    expect(rule(sheet(), '.closing', NARROW)).toMatchObject({
      'grid-template-columns': 'minmax(0, 1fr)',
    });
  });

  it('on a phone: a 32px title, tighter cards, the closing button full width', () => {
    expect(rule(sheet(), '.top h1', PHONE)).toMatchObject({ 'font-size': '32px' });
    expect(rule(sheet(), '.closing', PHONE)).toMatchObject({ padding: '20px 18px' });
    expect(rule(sheet(), '.form button', PHONE)).toMatchObject({ width: '100%' });
  });
});

describe('/agencies on the design', () => {
  const sheet = () => css('components/v2/screens/agencies/AgenciesScreen.module.css');
  const render = async () => {
    const { default: Page } = await import('../../app/agencies/page');
    return docOf(renderToStaticMarkup(Page() as ReactElement));
  };

  it('the top, the prospect card, the one-pager, then the plans stacked', async () => {
    const doc = await render();
    const top = doc.querySelector('[data-v2-agc-top]')!;
    expect(top.className).toMatch(mod('top'));
    expect(top.querySelector('h1')).not.toBeNull();
    const prospect = doc.querySelector('[data-v2-agc-prospect] > [data-v2-card="sunken"]')!;
    expect(prospect.className).toMatch(mod('prospect'));
    // One orange button: Start free. The prospect form's is neutral.
    expect(doc.querySelectorAll('[data-v2-primary]')).toHaveLength(1);
    expect(top.querySelector('[data-v2-primary]')!.textContent).toBe('Start free');
    expect(prospect.querySelector('[data-v2-primary]')).toBeNull();
    const plans = doc.querySelector('[data-v2-agc-plans]')!;
    expect(plans.className).toMatch(mod('plans'));
    // "Compare all plans" is a neutral, bordered button.
    const compare = [...plans.querySelectorAll('a')].find(
      (a) => a.textContent === 'Compare all plans',
    );
    expect(compare!.getAttribute('data-v2-button')).toBe('default');
    // The page still carries its "Coming soon" marks (agencies-screen.test.tsx holds each one).
    expect(doc.querySelectorAll('[data-v2-coming]').length).toBeGreaterThan(0);
  }, 60_000);

  it('draws the top and the trial row at the design’s sizes', () => {
    expect(rule(sheet(), '.top h1')).toMatchObject({ 'font-size': '46px', 'line-height': '1.06' });
    expect(rule(sheet(), '.top .sub')).toMatchObject({ 'font-size': '19px', 'max-width': '60ch' });
    expect(rule(sheet(), '.trialRow')).toMatchObject({ 'margin-top': '28px', gap: '10px 16px' });
    expect(rule(sheet(), '.trialRow [data-v2-button]')).toMatchObject({ 'min-height': '48px' });
  });

  it('puts the prospect card’s copy left and form right at 880px and wider, stacked below', () => {
    expect(rule(sheet(), '.prospect')).toMatchObject({
      display: 'grid',
      'grid-template-columns': 'minmax(0, 1fr) minmax(0, 1fr)',
      padding: '28px',
    });
    expect(rule(sheet(), '.prospectTitle')).toMatchObject({ 'font-size': '22px' });
    expect(rule(sheet(), '.prospect', NARROW)).toMatchObject({
      'grid-template-columns': 'minmax(0, 1fr)',
    });
  });

  it('draws the one-pager on the sunken paper, its grades and its fixes table', () => {
    expect(rule(sheet(), '.cardHead')).toMatchObject({
      padding: '18px 20px',
      'border-bottom': '1px solid var(--v2-line)',
    });
    expect(rule(sheet(), '.paper')).toMatchObject({ padding: '24px', background: 'var(--v2-s2)' });
    expect(rule(sheet(), '.paper .onePager')).toMatchObject({
      'max-width': '640px',
      display: 'grid',
      gap: '16px',
      background: 'none',
    });
    expect(rule(sheet(), '.grades [data-v2-grade]')).toMatchObject({
      flex: '1 1 180px',
      'border-radius': '6px',
    });
    expect(rule(sheet(), '.grades span[data-v2-grade-letter]')).toMatchObject({
      'font-size': '34px',
    });
    expect(
      rule(sheet(), ".grades [data-v2-grade-withheld] span[aria-hidden='true']"),
    ).toMatchObject({
      'font-size': '34px',
    });
    expect(rule(sheet(), '.fixes')).toMatchObject({
      border: '1px solid var(--v2-line)',
      'border-radius': '6px',
    });
    expectDashedPill(sheet(), '.page span[data-v2-pill]');
  });

  it('draws the plans as stacked cards: the table head in mono, not capitals, the steps, the cost', () => {
    expect(rule(sheet(), '.plans')).toMatchObject({
      display: 'grid',
      'grid-template-columns': 'minmax(0, 1fr)',
      gap: '20px',
    });
    expect(rule(sheet(), '.plans thead th')).toMatchObject({
      'font-family': 'var(--v2-font-mono)',
      'font-size': '12px',
    });
    expect(rule(sheet(), '.plans thead th')['text-transform']).toBeUndefined();
    expect(rule(sheet(), '.steps')).toMatchObject({ 'font-size': '15.5px', gap: '12px' });
    expect(rule(sheet(), '.costLine:first-of-type')).toMatchObject({ 'font-size': '18px' });
  });

  it('on a phone: a 32px title, the trial button full width, the paper tighter', () => {
    expect(rule(sheet(), '.top h1', PHONE)).toMatchObject({ 'font-size': '32px' });
    expect(rule(sheet(), '.trialRow [data-v2-button]', PHONE)).toMatchObject({ width: '100%' });
    expect(rule(sheet(), '.paper', PHONE)).toMatchObject({ padding: '14px' });
  });
});

describe('/status on the design', () => {
  const sheet = () => css('components/v2/screens/status/StatusScreen.module.css');

  it('is drawn natively in the long-form frame, directly under the shell (issue #425)', async () => {
    const { default: Page } = await import('../../app/(v2-kept)/v2-kept/status/page');
    const doc = docOf(renderToStaticMarkup(Page() as ReactElement));
    const content = doc.querySelector('[data-v2-shell] > [data-v2-native]')!;
    expect(content).not.toBeNull();
    expect(doc.querySelector('[data-v1-content]')).toBeNull();
    expect(doc.querySelector('[data-v2-legal-frame]')!.className).toMatch(mod('frame'));
    expect(doc.querySelector('[data-v2-kept]')).toBeNull();
    expect(doc.querySelectorAll('h1')).toHaveLength(1);
    expect(doc.querySelectorAll('main')).toHaveLength(1);
    const main = content.querySelector('main[data-v2-status]')!;
    expect(main.className).toMatch(mod('main'));
    // The two facts, as cards, then the support line.
    expect([...main.children].map((el) => el.tagName)).toEqual(['H1', 'P', 'DIV', 'DIV', 'P']);
    expect(main.querySelectorAll(':scope > div')[0]!.className).toMatch(mod('card'));
  }, 60_000);

  it('the visual harness draws the same frame', async () => {
    const { KEPT_RENDERS } = await import('../../app/(v2-preview)/kept-preview/_lib/kept-renders');
    const html = renderToStaticMarkup((await KEPT_RENDERS.status!()) as ReactElement);
    expect(html).toContain('data-v2-status=""');
    expect(html).not.toContain('data-v2-kept');
    expect(html).not.toContain('data-v1-content');
  }, 60_000);

  it('draws the narrow long-form column, the facts as cards, the commit wrapping anywhere', () => {
    expect(rule(sheet(), '.main')).toMatchObject({
      'max-width': 'calc(560px + 2 * var(--v2-gutter))',
      padding: '56px var(--v2-gutter) 96px',
    });
    expect(rule(sheet(), '.title')).toMatchObject({
      'font-size': '40px',
      'font-weight': '600',
      'line-height': '1.1',
      'text-wrap': 'balance',
    });
    expect(rule(sheet(), '.card')).toMatchObject({
      padding: '24px',
      'border-radius': '8px',
      background: 'var(--v2-s1)',
    });
    expect(rule(sheet(), '.state')).toMatchObject({ 'font-size': '20px', 'font-weight': '600' });
    expect(rule(sheet(), '.card p')).toMatchObject({ 'overflow-wrap': 'anywhere' });
    expect(rule(sheet(), '.support')).toMatchObject({
      margin: '24px 0 0',
      'font-size': '15px',
    });
  });

  it('on a phone: a 30px title, the facts at 16.5px, the cards keeping their 24px padding', () => {
    expect(rule(sheet(), '.title', PHONE)).toMatchObject({ 'font-size': '30px' });
    expect(rule(sheet(), '.main', PHONE)).toMatchObject({ 'font-size': '16.5px' });
    // The design's 390px screen keeps the cards' 24px: the phone block sets no card rule.
    const phone = sheet().slice(sheet().indexOf(PHONE));
    expect(phone).not.toMatch(/\.card/);
  });

  it('prints the content only: the long-form frame hides the header and footer', () => {
    expect(css('components/v2/screens/legal/LongformScreen.module.css')).toMatch(
      /@media print\s*\{\s*\.frame > \[data-v2-shell\] > header,\s*\.frame > \[data-v2-shell\] > \[data-v2-footer\],/,
    );
  });
});

describe('the file, section by section (note 026.2)', () => {
  const sheets = {
    help: () => css('components/v2/screens/help/Help.module.css'),
    developers: () => css('components/v2/screens/developers/DevelopersScreen.module.css'),
    agencies: () => css('components/v2/screens/agencies/AgenciesScreen.module.css'),
    status: () => css('components/v2/screens/status/StatusScreen.module.css'),
  };

  it('balances each page’s title and section heads, as the design does', () => {
    expect(rule(sheets.help(), '.main h1,\n.main h2')).toMatchObject({ 'text-wrap': 'balance' });
    expect(rule(sheets.developers(), '.page h1,\n.page h2')).toMatchObject({
      'text-wrap': 'balance',
    });
    expect(rule(sheets.agencies(), '.page h1,\n.page h2')).toMatchObject({
      'text-wrap': 'balance',
    });
    expect(rule(sheets.status(), '.title')).toMatchObject({ 'text-wrap': 'balance' });
  });

  it('bullets an article’s lists, as the design does', () => {
    expect(rule(sheets.help(), '.list')).toMatchObject({ 'list-style': 'disc' });
  });

  it('numbers How agencies use it', () => {
    expect(rule(sheets.agencies(), '.steps')).toMatchObject({ 'list-style': 'decimal' });
  });

  it('stacks the developer list form on a phone, its button full width', () => {
    expect(rule(sheets.developers(), '.listForm', PHONE)).toMatchObject({
      'flex-direction': 'column',
      'align-items': 'stretch',
    });
    expect(rule(sheets.developers(), '.listForm button', PHONE)).toMatchObject({ width: '100%' });
  });
});
