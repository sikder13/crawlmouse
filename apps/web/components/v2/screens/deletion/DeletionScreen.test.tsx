/**
 * The delete and restore links' refusals, in D2's door card (research/v2-small-pages.html: del_invalid,
 * del_already, res_invalid, res_closed, res_notyet). The words are production's (LINK_STATES). The
 * pages a working link opens, which D2 does not draw, keep their own layout.
 */
import { JSDOM } from 'jsdom';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { DeletionFlow } from '../../../../lib/v2/account/deletion-link';
import { LINK_STATES } from '../../../../lib/v2/copy/deletion';
import door from '../invite/InviteScreen.module.css';
import { DeletionScreen } from './DeletionScreen';

const card = (flow: DeletionFlow, code: string) =>
  new JSDOM(
    renderToStaticMarkup(<DeletionScreen flow={flow} view={{ ok: false, code }} />),
  ).window.document.querySelector('main > section')!;

const FLOWS: readonly DeletionFlow[] = ['deleteConfirm', 'restore'];
const CODES = Object.keys(LINK_STATES);
const CASES = FLOWS.flatMap((flow) =>
  CODES.map((code) => [`${flow} ${code}`, flow, code] as const),
);

describe('the delete and restore refusals in D2’s door card', () => {
  it('reads every refusal production names', () => {
    expect(CODES.length).toBeGreaterThanOrEqual(5);
  });

  it.each(CASES)('%s: one card, the title and the line, nothing more', (_n, flow, code) => {
    const c = card(flow, code);
    expect(c.className).toContain(door.card!);
    const h1 = c.querySelector('h1')!;
    expect(h1.textContent).toBe(LINK_STATES[code]!.title);
    expect(h1.className).toContain(door.title!);
    const p = c.querySelector('p')!;
    expect(p.className).toBe(door.line);
    expect(p.textContent).toBe(LINK_STATES[code]!.body);
    expect(c.children.length).toBe(2);
    expect(c.querySelectorAll('form, button').length).toBe(0);
  });

  it.each(FLOWS)('%s: a code it does not name reads as the used-or-expired link', (flow) => {
    const c = card(flow, 'something_else');
    expect(c.querySelector('h1')!.textContent).toBe(LINK_STATES.invalid_link!.title);
    expect(c.className).toContain(door.card!);
  });
});
