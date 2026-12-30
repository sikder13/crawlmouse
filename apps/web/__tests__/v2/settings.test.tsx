/**
 * Settings against Final-Settings: the visible text outside the rail equals the locked HTML with the
 * registered changes applied (lib/v2/copy/settings.ts) and nothing else; one orange element, Save;
 * every form posts to a known route and is stopped; the email field is filled from the account.
 */
import { JSDOM } from 'jsdom';
import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { PlanScreen } from '../../components/v2/screens/settings/PlanScreen';
import { SettingsScreen } from '../../components/v2/screens/settings/SettingsScreen';
import {
  settingsAgencyPreview,
  settingsPreview,
} from '../../app/(v2-preview)/v2-preview/_preview/screens';
import { ACCOUNT_ACTIONS } from '../../lib/v2/view/account-actions';
import { CC27B_ROUTES } from '../../lib/v2/view/settings';
import { ACCOUNT_ELEMENTS, CC27_ELEMENTS, CC31_SEAT_ELEMENTS } from './_lib/screens';
import { expected, firstDifference, locked, renderedText, withoutShell } from './_lib/lock';

const render = (name: 'home' | 'clean') =>
  renderToStaticMarkup(<SettingsScreen data={settingsPreview(name)} />);
const primaries = (html: string) => html.match(/data-v2-primary=""/g) ?? [];
const main = (html: string) => html.slice(html.indexOf('<main'));
const ROUTES = [...Object.values(ACCOUNT_ACTIONS), ...Object.values(CC27B_ROUTES)].map(
  (a) => new RegExp(`^${a.route.replace(/\[\w+\]/g, '[^/]+')}$`),
);

describe('Settings against Final-Settings', () => {
  const html = render('home');

  it('reads as the locked HTML outside the rail, with each registered change and nothing else', () => {
    expect(
      firstDifference(
        expected(withoutShell(locked('Final-Settings.dc.html')).rest, 'settings'),
        renderedText(withoutShell(html).rest),
      ),
    ).toBeNull();
  });

  it('marks Settings in the rail and has one orange element: Save', () => {
    expect(html).toMatch(/aria-current="page"[^>]*><span>Settings</);
    expect(primaries(html)).toHaveLength(1);
    expect(html).toMatch(/data-v2-primary=""[^>]*>Save</);
  });

  it('posts every form on the page to a route ACCOUNT_ACTIONS or CC27B_ROUTES names, never with a GET', () => {
    const forms = [...main(html).matchAll(/<form [^>]*>/g)].map(([tag]) => [
      tag.match(/ method="([^"]+)"/)?.[1],
      tag.match(/ action="([^"]+)"/)?.[1],
    ]);
    // The account form, two email switches and Keep; Delete is a link to its confirmation step.
    expect(forms).toHaveLength(4);
    for (const [method, action] of forms) {
      expect(method).toBe('post');
      expect(
        ROUTES.some((r) => r.test(action!)),
        action,
      ).toBe(true);
    }
  });

  it('fills the address field from the account and ties each hint to its field', () => {
    const input = html.match(/<input [^>]*id="account-email"[^>]*>/)![0];
    expect(input).toContain('name="newEmail"');
    expect(input).toContain('value="you@company.com"');
    expect(input).toContain('aria-describedby="account-email-hint"');
    expect(html).toContain('id="account-email-hint"');
  });
});

describe('one plan card (issue #771)', () => {
  const draw = (path: string) =>
    new JSDOM(
      renderToStaticMarkup(
        { ...ACCOUNT_ELEMENTS, ...CC27_ELEMENTS, ...CC31_SEAT_ELEMENTS }[path]!(),
      ),
    ).window.document;
  const RAIL_CARD = 'aside [data-v2-rail-card]';
  const PAGE_CARD = 'main [data-v2-plan-card]';

  it.each([
    ['a trial', '/v2-preview/screens/settings'],
    ['Free', '/v2-preview/screens/settings/free'],
    ['Agency', '/v2-preview/screens/settings/agency'],
    ['the plan page', '/v2-preview/screens/settings/plan'],
  ])('Settings, %s: the page draws the plan card and the rail draws none', (_name, path) => {
    const doc = draw(path);
    expect(doc.querySelectorAll(PAGE_CARD)).toHaveLength(1);
    expect(doc.querySelectorAll(RAIL_CARD)).toHaveLength(0);
  });

  it('the plan page of an Agency account outside a trial draws one too', () => {
    const data = settingsAgencyPreview();
    expect(data.shell.plan).not.toBeNull();
    const doc = new JSDOM(renderToStaticMarkup(<PlanScreen data={data} />)).window.document;
    expect(doc.querySelectorAll(PAGE_CARD)).toHaveLength(1);
    expect(doc.querySelectorAll(RAIL_CARD)).toHaveLength(0);
  });

  it.each([
    ['the dashboard', '/v2-preview/screens/dashboard'],
    ['Alerts', '/v2-preview/screens/alerts'],
    ['Integrations', '/v2-preview/screens/settings/integrations'],
    ['deleting the account', '/v2-preview/screens/settings/delete'],
    ['Seats, on a trial', '/v2-preview/screens/seats/pro-full'],
    ['Seats, on Agency', '/v2-preview/screens/seats'],
  ])('%s keeps the rail’s card, and has no other', (_name, path) => {
    const doc = draw(path);
    expect(doc.querySelectorAll(RAIL_CARD)).toHaveLength(1);
    expect(doc.querySelectorAll(PAGE_CARD)).toHaveLength(0);
  });

  it('leaves the rail’s foot as other pages have it: Plan & billing, the address and Log out', () => {
    const foot = (path: string) => {
      const el = draw(path).querySelector('[data-v2-rail-foot]')!;
      return {
        plan: el.querySelector('[data-v2-rail-plan]')!.textContent,
        email: el.querySelector('[data-v2-rail-email]')!.textContent,
        logOut: el.querySelector('form[action="/api/auth/logout"] button')!.textContent,
      };
    };
    const settings = foot('/v2-preview/screens/settings');
    expect(settings).toEqual({
      plan: 'Plan & billingTrial · 8 days left',
      email: 'you@company.com',
      logOut: 'Log out',
    });
    expect(foot('/v2-preview/screens/settings/plan')).toEqual(settings);
    expect(foot('/v2-preview/screens/alerts')).toEqual(settings);
  });
});

describe('Settings, free', () => {
  it('has one orange element and no trial reminder date', () => {
    const html = render('clean');
    expect(primaries(html)).toHaveLength(1);
    expect(html).toContain('only during a trial');
  });
});
