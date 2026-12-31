/**
 * The stored Rules tab's headline (issue #757): each masked address is in an element that does not
 * wrap, the words around it are not, and the text is what the view wrote.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { alertsTabPreview } from '../../app/(v2-preview)/v2-preview/_preview/screens';
import { AlertsTabs } from '../../components/v2/screens/alerts/AlertsTabs';
import styles from '../../components/v2/screens/alerts/Incidents.module.css';
import { INCIDENTS_COPY } from '../../lib/v2/copy/incidents';
import { listOf } from '../../lib/v2/format';
import { maskAddresses } from '../../lib/v2/monitor/sent-list';
import { withMaskedShell } from '../../lib/v2/view/stored-rules';

const S = INCIDENTS_COPY.storedRules;
const h1 = (el: ReactElement) =>
  new JSDOM(`<body>${renderToStaticMarkup(el)}</body>`).window.document.querySelector('main h1')!;
const titled = (tab: 'incidents' | 'rules' | 'sent', title: string) => {
  const data = alertsTabPreview(tab);
  return h1(<AlertsTabs data={{ ...data, head: { ...data.head, title } }} />);
};
const whole = (el: Element) =>
  [...el.querySelectorAll(`.${styles.address}`)].map((s) => s.textContent);

describe('the stored rules’ headline', () => {
  it('the address’s class keeps it on one line', () => {
    const css = readFileSync(
      join(__dirname, '../../components/v2/screens/alerts/Incidents.module.css'),
      'utf8',
    );
    expect(css).toMatch(/\n\.address \{\s*white-space: nowrap;\s*\}/);
    expect(styles.address).toBeTruthy();
  });

  it.each<[string, string[], string[]]>([
    ['one', ['o…@example.test'], ['o…@example.test']],
    ['one of a single character', ['…@example.test'], ['…@example.test']],
    [
      'several, with Slack',
      ['o…@example.test', 'd…@mail.example.co.uk', 'm…@example.test', 'Slack (#seo)'],
      ['o…@example.test', 'd…@mail.example.co.uk', 'm…@example.test'],
    ],
    [
      'several that read the same',
      [S.sameWords('o…@example.test', 2), 'd…@example.test'],
      ['o…@example.test', 'd…@example.test'],
    ],
  ])('%s: each address alone is held together, and the text is unchanged', (_, who, addresses) => {
    const title = S.title(listOf(who));
    const el = titled('rules', title);
    expect(el.textContent).toBe(title);
    expect(whole(el)).toEqual(addresses);
  });

  it('stays masked under a frame whose email and account block are whole (issue #807)', () => {
    const data = alertsTabPreview('rules');
    const me = { ...data.shell.me, account: 'Shop of boss@shop.example', email: 'me@shop.example' };
    const title = S.title('m…@shop.example');
    const shown = withMaskedShell(
      { ...data, shell: { ...data.shell, me, switcher: null }, head: { ...data.head, title } },
      maskAddresses,
    );
    const { document } = new JSDOM(renderToStaticMarkup(<AlertsTabs data={shown} />)).window;
    expect(document.querySelector('[data-v2-rail-email]')!.textContent).toBe(me.email);
    expect(document.querySelector('[data-v2-account-block] b')!.textContent).toBe(me.account);
    expect(whole(document.querySelector('main h1')!)).toEqual(['m…@shop.example']);
  });

  it('a title with no address, and the other tabs’, are plain text as before', () => {
    for (const title of [S.differsTitle, S.nobodyTitle, S.title('Slack (#seo)')])
      expect(titled('rules', title).innerHTML).toBe(title);
    for (const tab of ['incidents', 'sent'] as const) {
      const { title } = alertsTabPreview(tab).head;
      expect(titled(tab, title).innerHTML).toBe(title);
      expect(titled(tab, S.title('o…@example.test')).children).toHaveLength(0);
    }
  });
});
