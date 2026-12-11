/**
 * Alerts as d1/research/v2-alerts.html draws it (r5, CTO note 204). That file replaces the
 * Final-Alerts lock, as d1/092 and d1/094 replaced the result locks (Q1's ruling on the allowance is
 * recorded in the PR): the head band with the newest alert and its facts, Sent grouped by message,
 * one orange element in the band, every form posting to a known route.
 */
import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { AlertsScreen } from '../../components/v2/screens/alerts/AlertsScreen';
import { alertsPreview } from '../../app/(v2-preview)/v2-preview/_preview/screens';
import { ACCOUNT_ACTIONS } from '../../lib/v2/view/account-actions';
import { CC27B_ROUTES } from '../../lib/v2/view/settings';

const render = (name: 'home' | 'clean') =>
  renderToStaticMarkup(<AlertsScreen data={alertsPreview(name)} />);
const primaries = (html: string) => html.match(/data-v2-primary=""/g) ?? [];
const main = (html: string) => html.slice(html.indexOf('<main'));
const ROUTES = [...Object.values(ACCOUNT_ACTIONS), ...Object.values(CC27B_ROUTES)].map(
  (a) => new RegExp(`^${a.route.replace(/\[\w+\]/g, '[^/]+')}$`),
);

describe('Alerts as d1/research/v2-alerts.html draws it', () => {
  const html = render('home');
  const data = alertsPreview('home');
  const esc = (v: string) =>
    v.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/'/g, '&#x27;');
  const band = () => {
    const at = html.indexOf('data-v2-situation="alert"');
    return html.slice(at, html.indexOf('</section>', at));
  };

  it('heads the page with the newest alert: its sentence, where it went, and that alert’s facts', () => {
    const b = data.band!;
    expect(band()).toContain(`>${esc(b.title)}</h1>`);
    for (const v of [b.eyebrow, b.lead, b.facts.title]) expect(band()).toContain(esc(v));
    for (const r of b.facts.rows) {
      for (const v of [r.label, r.value, r.note ?? '']) expect(band()).toContain(esc(v));
    }
  });

  it('lists what was sent by message, each headed by its time, site and channels', () => {
    const heads = [...html.matchAll(/data-v2-message="[^"]*"[^>]*>([^<]*)</g)].map((m) => m[1]);
    expect(heads).toEqual(data.fired.messages.map((m) => esc(m.label)));
    for (const r of data.fired.rows) expect(html).toContain(esc(r.what));
  });

  it('marks Alerts in the rail and has one orange element, the band’s fix', () => {
    expect(html).toMatch(/aria-current="page"[^>]*><span>Alerts</);
    expect(primaries(html)).toHaveLength(1);
    expect(primaries(band())).toHaveLength(1);
    expect(band()).toContain(`href="${data.band!.action!.href}"`);
  });

  it('posts every form on the page to a route ACCOUNT_ACTIONS or CC27B_ROUTES names, never with a GET', () => {
    const forms = [...main(html).matchAll(/<form [^>]*>/g)].map(([tag]) => [
      tag.match(/ method="([^"]+)"/)?.[1],
      tag.match(/ action="([^"]+)"/)?.[1],
    ]);
    expect(forms).toHaveLength(6); // one switch per rule
    for (const [method, action] of forms) {
      expect(method).toBe('post');
      expect(
        ROUTES.some((r) => r.test(action!)),
        action,
      ).toBe(true);
    }
  });

  it('names each link by where it goes, and by the row it opens for a screen reader (WCAG 2.4.4)', () => {
    expect(html).toMatch(
      />Open the fix<span [^>]*data-v2-sr-only=""> crawler blocked: Claude-SearchBot, all pages/,
    );
    expect(html).toMatch(
      />Open the check<span [^>]*data-v2-sr-only=""> crawler blocked: ClaudeBot/,
    );
    expect(html).not.toMatch(/>Open<span/);
  });
});

describe('Alerts, free', () => {
  it('has no orange element and nothing to open', () => {
    const html = render('clean');
    expect(primaries(html)).toHaveLength(0);
    expect(html).toContain('No alerts sent yet.');
  });
});
