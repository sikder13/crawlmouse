/**
 * The emailed-link pages for a change of sign-in address, in D2's door card
 * (research/v2-small-pages.html: emailChange_ready, _done, _unusable, _taken and the four emailUndo_*).
 * The words are the ones production shows (EMAIL_CHANGE_COPY); only the frame is D2's.
 */
import { JSDOM } from 'jsdom';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { EmailLinkFlow, EmailLinkView } from '../../../../lib/v2/account/email-change-page';
import { LINK_FLOWS } from '../../../../lib/v2/account/link-cookie';
import { EMAIL_CHANGE_COPY } from '../../../../lib/v2/copy/email-change';
import door from '../invite/InviteScreen.module.css';
import { EmailLinkScreen } from './EmailLinkScreen';

const doc = (flow: EmailLinkFlow, view: EmailLinkView) =>
  new JSDOM(renderToStaticMarkup(<EmailLinkScreen flow={flow} view={view} />)).window.document;

const FLOWS: readonly EmailLinkFlow[] = ['emailChange', 'emailUndo'];
const VIEWS: [string, EmailLinkView][] = [
  ['ready', { state: 'ready', address: 'ops@example.com' }],
  ['done', { state: 'done' }],
  ['unusable', { state: 'unusable' }],
  ['taken', { state: 'refused', code: 'address_taken' }],
];
const CASES = FLOWS.flatMap((flow) => VIEWS.map(([n, v]) => [`${flow} ${n}`, flow, v] as const));

/** What production says for each state: the heading and the one line. */
function words(flow: EmailLinkFlow, view: EmailLinkView): [string, string] {
  const c = EMAIL_CHANGE_COPY[flow];
  if (view.state === 'ready') return [c.ready.heading, c.ready.lead(view.address)];
  if (view.state === 'done') return [c.done.heading, c.done.lead];
  if (view.state === 'refused') return [c.title, c.refused[view.code]];
  return [c.unusable.heading, c.unusable.lead];
}

describe('the address-change links in D2’s door card', () => {
  it.each(CASES)('%s: one card, the heading and the line in the door’s parts', (_n, flow, view) => {
    const d = doc(flow, view);
    const card = d.querySelector('main > section')!;
    expect(card.className).toContain(door.card!);
    const h1 = card.querySelector('h1')!;
    const [heading, line] = words(flow, view);
    expect(h1.textContent).toBe(heading);
    expect(h1.className).toContain(door.title!);
    const p = card.querySelector('p')!;
    expect(p.className).toBe(door.line);
    expect(p.textContent).toBe(line);
  });

  it.each(CASES.filter(([, , v]) => v.state !== 'ready'))(
    '%s: no form and no button, nothing after the line',
    (_n, flow, view) => {
      const card = doc(flow, view).querySelector('main > section')!;
      expect(card.querySelectorAll('form, button').length).toBe(0);
      expect(card.children.length).toBe(2);
    },
  );

  it.each(FLOWS)('%s ready: a POST to the flow’s route, with the one orange button', (flow) => {
    const d = doc(flow, { state: 'ready', address: 'ops@example.com' });
    const form = d.querySelector('main > section > form')!;
    expect(form.getAttribute('method')).toBe('post');
    expect(form.getAttribute('action')).toBe(LINK_FLOWS[flow].api);
    expect(form.querySelector('button[type="submit"]')!.textContent).toBe(
      EMAIL_CHANGE_COPY[flow].ready.button,
    );
    expect(d.querySelectorAll('[data-v2-primary]').length).toBe(1);
  });

  it.each(FLOWS)('%s taken: the refusal is the alert', (flow) => {
    const p = doc(flow, { state: 'refused', code: 'address_taken' }).querySelector(
      'main > section > p',
    )!;
    expect(p.getAttribute('role')).toBe('alert');
  });
});
