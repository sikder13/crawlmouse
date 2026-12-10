/**
 * The invitation page in D2's door card (research/v2-small-pages.html, inv_out, inv_in, inv_mismatch,
 * inv_full, inv_gone, inv_nolink): the title in the display face, the lines, a refusal as the boxed
 * notice, and D2's sizes for the card. Every preview state takes the same parts.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { INVITE_PREVIEWS } from '../../../../app/(v2-preview)/v2-preview/_preview/seats';
import { InviteScreen } from './InviteScreen';
import styles from './InviteScreen.module.css';

const css = readFileSync(join(__dirname, 'InviteScreen.module.css'), 'utf8');
/** The declarations of the rule whose selector list is exactly `selector`, outside any @media. */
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

const pages = Object.entries(INVITE_PREVIEWS).map(
  ([path, make]) =>
    [
      path,
      new JSDOM(renderToStaticMarkup(<InviteScreen data={make()} />)).window.document,
    ] as const,
);

describe('the invitation page in D2’s door card', () => {
  it.each(pages)('%s: the title takes the door’s face, each line the door’s line', (_path, doc) => {
    expect(doc.querySelector('h1')!.className).toContain(styles.title!);
    const card = doc.querySelector('main > section')!;
    for (const p of card.querySelectorAll(':scope > p:not([role])')) {
      expect([styles.line, styles.note]).toContain(p.className);
    }
  });

  it('draws a refusal as the boxed notice', () => {
    const mismatch = pages.find(([p]) => p.endsWith('/mismatch'))![1];
    const notice = mismatch.querySelector('[role="status"]')!;
    expect(notice.className).toBe(styles.notice);
    expect(rule('.notice')).toContain('border-left: 3px solid var(--v2-warn);');
    expect(rule('.notice')).toContain('background: var(--v2-s2);');
  });

  it('holds D2’s sizes: a 560px card padded 28px, a 26px title, 15.5px lines, 44px buttons', () => {
    expect(rule('.card')).toContain('max-width: 560px;');
    expect(rule('.card')).toContain('padding: 28px;');
    expect(rule('.card')).toContain('gap: 14px;');
    expect(rule('.title')).toContain('font: 600 26px/1.25 var(--v2-font-display);');
    expect(rule('.line')).toContain('font-size: 15.5px;');
    expect(rule('.card :is(a, button)')).toContain('min-height: 44px;');
  });

  it('on a phone: a 22px title, the card padded 22px 18px, the button the card’s width', () => {
    expect(rule('.title', '(max-width: 760px)')).toContain('font-size: 22px;');
    expect(rule('.card', '(max-width: 760px)')).toContain('padding: 22px 18px;');
    expect(rule('.card :is(a, button)', '(max-width: 760px)')).toContain('width: 100%;');
  });
});
