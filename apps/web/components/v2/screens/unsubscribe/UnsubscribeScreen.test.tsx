/**
 * The unsubscribe page in D2's door card (research/v2-small-pages.html, un_ask_alerts, un_done_alerts,
 * un_ask_summary, un_done_summary, un_expired, un_invalid, un_unavailable). The words are the ones
 * production shows (UNSUBSCRIBE_COPY), plus D2's note under the button on the ask state.
 */
import { JSDOM } from 'jsdom';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  UNSUBSCRIBE_COPY,
  type UnsubscribePageView as UnsubscribeView,
} from '../../../../lib/v2/mail/unsubscribe';
import door from '../invite/InviteScreen.module.css';
import { UnsubscribeScreen } from './UnsubscribeScreen';

const doc = (view: UnsubscribeView) =>
  new JSDOM(renderToStaticMarkup(<UnsubscribeScreen view={view} />)).window.document;

const ask = (kind: 'alerts' | 'summary' | 'address'): UnsubscribeView => ({
  state: 'ask',
  kind,
  text: UNSUBSCRIBE_COPY.ask[kind],
  token: 'tok.en',
});

const STATES: [string, UnsubscribeView][] = [
  ['ask alerts', ask('alerts')],
  ['ask summary', ask('summary')],
  ['ask address', ask('address')],
  ['done address', { state: 'done', text: UNSUBSCRIBE_COPY.done.address }],
  ['done alerts', { state: 'done', text: UNSUBSCRIBE_COPY.done.alerts }],
  ['done summary', { state: 'done', text: UNSUBSCRIBE_COPY.done.summary }],
  ['expired', { state: 'refused', text: UNSUBSCRIBE_COPY.refused.expired }],
  ['invalid', { state: 'refused', text: UNSUBSCRIBE_COPY.refused.invalid }],
  ['unavailable', { state: 'refused', text: UNSUBSCRIBE_COPY.refused.unconfigured }],
];

describe('the unsubscribe page in D2’s door card', () => {
  it.each(STATES)('%s: one card, the title and the line in the door’s parts', (_n, view) => {
    const d = doc(view);
    const card = d.querySelector('main > section')!;
    expect(card.className).toContain(door.card!);
    const h1 = card.querySelector('h1')!;
    expect(h1.textContent).toBe(UNSUBSCRIBE_COPY.title);
    expect(h1.className).toContain(door.title!);
    const line = card.querySelector(`p.${door.line}`)!;
    expect(line.textContent).toBe(view.text);
  });

  it.each(STATES.filter(([, v]) => v.state !== 'ask'))(
    '%s: no form, no button, nothing more than the line',
    (_n, view) => {
      const d = doc(view);
      const card = d.querySelector('main > section')!;
      expect(card.querySelectorAll('form, button, input').length).toBe(0);
      expect(card.children.length).toBe(2);
    },
  );

  it.each(['alerts', 'summary', 'address'] as const)(
    'ask %s: a POST to /api/unsubscribe with the token, the orange button, then D2’s note',
    (kind) => {
      const d = doc(ask(kind));
      const form = d.querySelector('form')!;
      expect(form.getAttribute('method')).toBe('post');
      expect(form.getAttribute('action')).toBe('/api/unsubscribe');
      const hidden = form.querySelector('input[type="hidden"]')!;
      expect([hidden.getAttribute('name'), hidden.getAttribute('value')]).toEqual(['t', 'tok.en']);
      const button = form.querySelector('button[type="submit"]')!;
      expect(button.textContent).toBe(UNSUBSCRIBE_COPY.button);
      expect(d.querySelectorAll('[data-v2-primary]').length).toBe(1);
      const note = form.nextElementSibling!;
      expect(note.className).toBe(door.note);
      expect(note.hasAttribute('data-v2-addition')).toBe(true);
      expect(note.textContent).toBe(UNSUBSCRIBE_COPY.scope[kind]);
    },
  );

  it('D2’s notes name the other mail’s own link and the mail that has none', () => {
    expect(UNSUBSCRIBE_COPY.scope.alerts).toBe(
      'This stops alert emails only. The Monday summary and the weekly incident digest have their own link. Sign-in links, emails about your account and billing notices still come: they have no unsubscribe link.',
    );
    expect(UNSUBSCRIBE_COPY.scope.summary).toBe(
      'This stops both the Monday summary and the weekly incident digest. Alert emails have their own link. Sign-in links, emails about your account and billing notices still come: they have no unsubscribe link.',
    );
    expect(UNSUBSCRIBE_COPY.scope.address).toBe(
      'This stops audit results, follow-ups, fixes, alerts, summaries and client reports to this address, including a result you ask for later. Sign-in links, emails about your account and billing notices still come: they have no unsubscribe link.',
    );
  });

  it('the question and the done line name what each link stops; the summary link names both emails', () => {
    expect(UNSUBSCRIBE_COPY.ask).toEqual({
      alerts: 'Stop alert emails to this address?',
      summary: 'Stop the Monday summary and the weekly incident digest to this address?',
      address: 'Stop audit email to this address?',
    });
    expect(UNSUBSCRIBE_COPY.done).toEqual({
      alerts: 'Done. Alerts are no longer emailed to this address.',
      summary:
        'Done. The Monday summary and the weekly incident digest are no longer emailed to this address.',
      address: 'Done. Audit email is no longer sent to this address.',
    });
  });
});
