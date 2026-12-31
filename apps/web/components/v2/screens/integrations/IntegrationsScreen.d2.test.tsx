/**
 * Settings › Integrations in D2's parts (research/v2-small-pages.html, in_on, in_none, in_free,
 * in_failed): the title in the display face, the Slack card as D2's panel with its head on no rule,
 * the controls on one wrapping row and the help as a link. The words and controls are unchanged.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { CLEAN_VIEWER } from '../../../../app/(v2-preview)/v2-preview/_preview/accounts';
import { fixture } from '../../../../lib/v2/fixtures';
import { clientRoutingView } from '../../../../lib/v2/view/client-routing';
import { integrationsView } from '../../../../lib/v2/view/integrations';
import { ClientRoutingTable } from './ClientRoutingTable';
import { IntegrationsScreen } from './IntegrationsScreen';
import styles from './IntegrationsScreen.module.css';

const bad = fixture('bad-site');
const PRO = { accountId: 'a0000000-0000-4000-8000-000000000001', now: bad.as_of };
const PAGES: [string, ReturnType<typeof integrationsView>][] = [
  ['Pro, connected', integrationsView(bad, PRO, 'WXYZ', 'owner')],
  ['Pro, not connected', integrationsView(bad, PRO, null, 'owner')],
  ['Free', integrationsView(fixture('clean-site'), CLEAN_VIEWER, null, 'owner')],
];
const doc = (v: ReturnType<typeof integrationsView>) =>
  new JSDOM(renderToStaticMarkup(<IntegrationsScreen data={v} />)).window.document;

const css = readFileSync(join(__dirname, 'IntegrationsScreen.module.css'), 'utf8');
const rule = (selector: string, media: string | null = null) => {
  const scope =
    media === null
      ? css.replace(/@media[^{]*\{(?:[^{}]*\{[^{}]*\})*\s*\}/g, '')
      : (new RegExp(
          `@media ${media.replace(/[()]/g, '\\$&')} \\{((?:[^{}]*\\{[^{}]*\\})*)\\s*\\}`,
        ).exec(css)?.[1] ?? '');
  const m = [...scope.matchAll(/([^{}]+)\{([^{}]*)\}/g)].find(
    (r) =>
      r[1]!
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .trim()
        .replace(/\s+/g, ' ') === selector,
  );
  if (!m) throw new Error(`no rule ${selector} ${media ?? ''}`);
  return m[2]!.replace(/\s+/g, ' ').trim();
};

describe('Settings › Integrations in D2’s parts', () => {
  it.each(PAGES)('%s: the title, and the card as D2’s panel', (_n, view) => {
    const d = doc(view);
    expect(d.querySelector('h1')!.className).toContain(styles.title!);
    const card = d.querySelector('[data-v2-integration="slack"]')!;
    expect(card.className).toContain(styles.panel!);
    const head = card.firstElementChild!;
    expect(head.className).toBe(styles.head);
    const h2 = head.querySelector('h2')!;
    expect(h2.className).toContain(styles.h2!);
    expect(h2.textContent).toBe(view.cards[0]!.title);
    expect(head.querySelector(`.${styles.sub}`)!.textContent).toBe(view.cards[0]!.body);
    expect(head.querySelector('[data-v2-pill]')!.textContent).toContain(
      view.cards[0]!.status.label,
    );
    const help = card.querySelector('a[target="_blank"]');
    if (help) expect(help.className).toBe(styles.lnk);
  });

  it('holds D2’s values: the panel, the head on no rule, the faces, the row, the link', () => {
    expect(rule('.panel')).toContain('padding: 20px 24px;');
    expect(rule('.panel')).toContain('gap: 12px;');
    expect(rule('.head')).not.toContain('border');
    expect(rule('.h2')).toContain('font: 600 18px/1.3 var(--v2-font-display);');
    expect(rule('.sub')).toContain('font-size: 14.5px;');
    expect(rule('.title')).toContain('font: 600 28px/1.25 var(--v2-font-display);');
    expect(rule('.body')).toContain('flex-wrap: wrap;');
    expect(rule('.lnk')).toContain('color: var(--v2-sec);');
    expect(rule('.lnk')).toContain('min-height: 44px;');
  });

  it('on a phone: the panel padded 16px, each form and its controls the panel’s width', () => {
    expect(rule('.panel', '(max-width: 760px)')).toContain('padding: 16px;');
    expect(rule('.body form', '(max-width: 760px)')).toContain('width: 100%;');
    expect(rule('.body form :is(button, input)', '(max-width: 760px)')).toContain('width: 100%;');
  });
});

describe('an agency’s client routes, a row a client', () => {
  it('names each row’s button for a screen reader by what it does and the client’s host', () => {
    const none = { slack: null, webhook: null, contact: null };
    const { table } = clientRoutingView([
      { id: 'a', host: 'a.example', ...none, contact: 'ops@a.example' },
      { id: 'b', host: 'b.example', ...none },
    ]);
    const d = new JSDOM(renderToStaticMarkup(<ClientRoutingTable table={table} />)).window.document;
    expect([...d.querySelectorAll('tbody a')].map((a) => a.textContent)).toEqual([
      'Change the route for a.example',
      'Set up the route for b.example',
    ]);
    // The page's button goes to the first client not set up.
    expect(d.querySelector('#client-to-set-up')!.textContent).toBe('b.example');
  });
});
